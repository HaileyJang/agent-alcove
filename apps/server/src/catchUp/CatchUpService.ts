import {
  CATCH_UP_MAX_PENDING_RUNS,
  CATCH_UP_MAX_WINDOW_DAYS,
  CatchUpStartError,
  CommandId,
  MessageId,
  catchUpThreadId,
  catchUpThreadWindow,
  isCatchUpLinkAllowed,
  type CatchUpGetRunInput,
  type CatchUpResult,
  type CatchUpRun,
  type CatchUpRunState,
  type CatchUpSettings,
  type CatchUpStartInput,
  type CatchUpStartResult,
  type ThreadId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as TwgCli from "../myWork/TwgCli.ts";
import { READ_ONLY_THREAD_DRIVERS } from "../orchestration-v2/RuntimePolicy.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  collectChannel,
  collectPullRequests,
  type CatchUpWindow,
  type CollectedPullRequests,
} from "./catchUpCollect.ts";
import {
  CatchUpRunRecord,
  RUN_RECORD_FILE,
  buildCatchUpMaterial,
  catchUpProblems,
  catchUpPrompt,
  catchUpReportText,
  formatInstant,
  isCatchUpReport,
  withoutIgnoredAuthors,
} from "./catchUpFiles.ts";
import * as SlackGateway from "./SlackGateway.ts";

const DAY_SECONDS = 86_400;
const FAILED_RUN_STATUSES: ReadonlySet<string> = new Set([
  "failed",
  "interrupted",
  "cancelled",
  "rolled_back",
]);
const NO_REPORT =
  "The agent finished without writing the report. What it wrote is below; open the thread to ask it again.";
const NO_PULL_REQUESTS: CollectedPullRequests = {
  merged: [],
  raised: [],
  referenced: [],
  unresolved: [],
  excluded: [],
  gaps: [],
};

const recordJson = Schema.fromJsonString(CatchUpRunRecord);
const decodeRecord = Schema.decodeUnknownOption(recordJson);
const encodeRecord = Schema.encodeEffect(recordJson);

const iso = (seconds: number) => DateTime.formatIso(DateTime.makeUnsafe(seconds * 1000));
const epochSeconds = (instant: string) => {
  const ms = Date.parse(instant);
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
};
/** The later of two ISO instants; null counts as before everything. */
const laterInstant = (a: string | null, b: string | null) => {
  if (a === null || b === null) return a ?? b;
  return (epochSeconds(b) ?? 0) > (epochSeconds(a) ?? 0) ? b : a;
};

type RunIdentity = NonNullable<ReturnType<typeof catchUpThreadWindow>>;
const identityKey = (run: RunIdentity) => `${run.from}:${run.to}:${run.requestId}`;
const firstMessageId = (run: RunIdentity) => MessageId.make(`message:catch-up:${identityKey(run)}`);

export class CatchUpService extends Context.Service<
  CatchUpService,
  {
    readonly get: Effect.Effect<CatchUpResult>;
    /** Creates the run's read-only thread at once; collecting and the agent's turn follow on their own. */
    readonly start: (
      input: CatchUpStartInput,
    ) => Effect.Effect<CatchUpStartResult, CatchUpStartError>;
    /** Where a catch-up thread's run stands, or null when the thread is not one. */
    readonly getRun: (input: CatchUpGetRunInput) => Effect.Effect<CatchUpRun | null>;
    /** Resolves once every collection queued so far has ended. */
    readonly drain: Effect.Effect<void>;
  }
>()("t3/catchUp/CatchUpService") {}

const make = Effect.fn("CatchUpService.make")(function* () {
  const slack = yield* SlackGateway.SlackGateway;
  const twg = yield* TwgCli.TwgCli;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  // One start per run at a time: a repeat waits, then finds the thread the first one made.
  const starts = yield* KeyedLock.make<string>();
  const admission = yield* Semaphore.make(1);
  // Runs this process is collecting or has queued; nothing else tells them from abandoned ones.
  const active = yield* Ref.make<ReadonlySet<ThreadId>>(new Set());
  const without = (threadId: ThreadId) =>
    Ref.update(active, (ids) => new Set([...ids].filter((id) => id !== threadId)));
  // Collections run one after another so two runs never double the load on Slack and twg.
  const jobs = yield* Queue.unbounded<Effect.Effect<void>>();
  yield* Effect.forkScoped(Effect.forever(Effect.flatten(Queue.take(jobs))));

  const catchUpSettings = serverSettings.getSettings.pipe(
    Effect.map((settings): CatchUpSettings | null => settings.catchUp),
    Effect.orElseSucceed(() => null),
  );
  const refuse = (reason: CatchUpStartError["reason"], message: string) =>
    new CatchUpStartError({ reason, message });
  const launchFailed = (step: string) => () =>
    refuse("launch-failed", `The catch-up could not be started (${step}).`);

  const readRecord = Effect.fn("CatchUpService.readRecord")(function* (folder: string) {
    const text = yield* fs.readFileString(path.join(folder, RUN_RECORD_FILE)).pipe(Effect.option);
    return Option.isNone(text) ? null : Option.getOrNull(decodeRecord(text.value));
  });
  const writeRecord = Effect.fn("CatchUpService.writeRecord")(function* (
    folder: string,
    record: CatchUpRunRecord,
  ) {
    yield* fs.writeFileString(path.join(folder, RUN_RECORD_FILE), yield* encodeRecord(record));
  });

  /** A run's state is read from its thread each time, so nothing stored can go stale. */
  const inspect = Effect.fn("CatchUpService.inspect")(function* (threadId: ThreadId) {
    const identity = catchUpThreadWindow(threadId);
    if (identity === null) return null;
    // Asked before the thread is read: a run that is sent and released while the reads below are
    // under way would otherwise look abandoned, with no message seen and no collector left.
    const wasActive = (yield* Ref.get(active)).has(threadId);
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null) return null;
    const record = shell.worktreePath == null ? null : yield* readRecord(shell.worktreePath);
    const seen = (
      state: CatchUpRunState,
      report = "",
      finishedAt: string | null = null,
      failure: string | null = null,
    ) => ({ identity, record, state, report, finishedAt, failure });
    // The catch-up is the run of the first message, whatever was asked in the thread later.
    const messageId = firstMessageId(identity);
    const { runs } = yield* threads.getThreadRecords(threadId, ["runs"], {
      runForMessageId: messageId,
    });
    const run = runs[0];
    if (run !== undefined) {
      const finishedAt = run.completedAt === null ? null : DateTime.formatIso(run.completedAt);
      if (run.status !== "completed") {
        return seen(FAILED_RUN_STATUSES.has(run.status) ? "failed" : "summarizing", "", finishedAt);
      }
      const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
        messageRunIds: [run.id],
        messageRoles: ["assistant"],
      });
      const report = catchUpReportText(messages.at(-1)?.text ?? "");
      // A turn that ended without a report showed the reader nothing, so it is no catch-up.
      return isCatchUpReport(report, record?.sections ?? [])
        ? seen("finished", report, finishedAt)
        : seen("failed", report, finishedAt, NO_REPORT);
    }
    const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
      messageIds: [messageId],
    });
    if (messages.some((message) => message.id === messageId)) return seen("summarizing");
    if (wasActive) return seen("collecting");
    // Not sent and not being collected here: it failed and said so, or a restart cut it off.
    return seen(record?.failure == null ? "interrupted" : "failed");
  });
  type Inspection = NonNullable<Effect.Success<ReturnType<typeof inspect>>>;

  /**
   * Takes an ended run off the pending list. Only one that finished with nothing skipped moves the
   * cutoff, and only forward, so a partial or failed run can never hide what it did not read.
   */
  const settle = Effect.fn("CatchUpService.settle")(function* (
    threadId: ThreadId,
    seen: Inspection | null,
  ) {
    if (seen !== null && (seen.state === "collecting" || seen.state === "summarizing")) return;
    const reached =
      seen?.state === "finished" && seen.record?.coverage?.complete === true
        ? seen.record.to
        : null;
    yield* serverSettings
      .updateCatchUpProgress((progress) => ({
        coveredTo: laterInstant(progress.coveredTo, reached),
        pendingRuns: progress.pendingRuns.filter((id) => id !== threadId),
      }))
      .pipe(Effect.ignore);
  });
  // A run whose thread cannot be read right now stays pending and is looked at again next time.
  const settlePending = (pending: ReadonlyArray<ThreadId>) =>
    Effect.forEach(
      pending,
      (threadId) =>
        inspect(threadId).pipe(
          Effect.flatMap((seen) => settle(threadId, seen)),
          Effect.ignore,
        ),
      { concurrency: 4, discard: true },
    );

  const collectAndSend = Effect.fn("CatchUpService.collectAndSend")(function* (job: {
    readonly threadId: ThreadId;
    readonly identity: RunIdentity;
    readonly folder: string;
    readonly settings: CatchUpSettings;
  }) {
    const { threadId, identity, folder, settings } = job;
    const blank = {
      from: iso(identity.from),
      to: iso(identity.to),
      timeZone: settings.timeZone,
      coverage: null,
      citations: {},
      origins: [],
      sections: [],
    };
    const fail = (failure: string) =>
      writeRecord(folder, { ...blank, failure }).pipe(Effect.ignore({ log: true }));

    // Nothing after this moment is read, so the cutoff may only move this far.
    const began = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const window: CatchUpWindow = { from: identity.from, to: Math.min(identity.to, began) };
    // One read of the credential for the whole run; without it no channel can be read.
    const reader =
      settings.slackChannels.length === 0 ? null : yield* slack.open.pipe(Effect.result);
    if (reader !== null && reader._tag === "Failure") {
      return yield* fail(`Slack could not be read. ${reader.failure.message}`);
    }
    const read =
      reader === null
        ? []
        : yield* Effect.forEach(
            settings.slackChannels,
            (channel) => collectChannel(reader.success, channel, window),
            { concurrency: 2 },
          );
    const unreadable = read.find((channel) => channel.unreadable !== null);
    if (read.length > 0 && read.every((channel) => channel.unreadable !== null)) {
      return yield* fail(`Slack could not be read. ${unreadable?.unreadable ?? ""}`.trim());
    }
    const channels = withoutIgnoredAuthors(read, settings.slackIgnoredAuthors);
    const pullRequests =
      settings.repos.length === 0
        ? NO_PULL_REQUESTS
        : yield* collectPullRequests(twg, {
            repos: settings.repos,
            excludes: settings.pullRequestExcludes,
            window,
            slackText: channels
              .flatMap((channel) => channel.threads.flatMap((t) => t.messages.map((m) => m.text)))
              .join("\n"),
          });
    const material = buildCatchUpMaterial({ settings, window, channels, pullRequests });

    const sent = yield* Effect.gen(function* () {
      yield* Effect.forEach(
        material.files,
        Effect.fnUntraced(function* (file) {
          const target = path.join(folder, ...file.path.split("/"));
          yield* fs.makeDirectory(path.dirname(target), { recursive: true });
          yield* fs.writeFileString(target, file.content);
        }),
        { discard: true },
      );
      yield* writeRecord(folder, {
        ...blank,
        to: iso(window.to),
        coverage: material.coverage,
        citations: material.citations,
        origins: material.origins,
        sections: material.sections,
        failure: null,
      });
      // Listed before the message goes out: a run that finishes while nobody watches is still
      // found, and its window still counts.
      yield* serverSettings.updateCatchUpProgress((progress) => ({
        coveredTo: progress.coveredTo,
        pendingRuns: progress.pendingRuns.includes(threadId)
          ? progress.pendingRuns
          : [...progress.pendingRuns, threadId],
      }));
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`command:catch-up:${identityKey(identity)}:message`),
        threadId,
        messageId: firstMessageId(identity),
        text: catchUpPrompt(settings.verbosity),
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "server",
      });
    }).pipe(Effect.exit);
    if (Exit.isFailure(sent)) {
      yield* Effect.logWarning("Catch-up could not hand its material to the agent.", sent.cause);
      yield* fail("What was collected could not be handed to the agent. Try again.");
    }
  });

  const startLocked = Effect.fn("CatchUpService.startLocked")(function* (
    input: CatchUpStartInput,
    identity: RunIdentity,
    settings: CatchUpSettings,
  ) {
    const threadId = catchUpThreadId(identity);
    const existing = yield* threads
      .getThreadShell(threadId)
      .pipe(Effect.mapError(launchFailed("read thread")));
    if (existing !== null) return { threadId };

    yield* settlePending(settings.pendingRuns);
    // Counted and reserved in one step, so starts that arrive together cannot all slip under the
    // limit. From here the thread counts as active, before it exists, and the page never sees a
    // new run as abandoned.
    const admitted = yield* admission.withPermits(1)(
      Effect.gen(function* () {
        // Active first: a run leaves it only after it is listed as pending, so read in this order
        // it is in one of the two, whenever its hand-over falls.
        const collecting = yield* Ref.get(active);
        const pending = (yield* catchUpSettings)?.pendingRuns ?? [];
        const unsettled = new Set([...collecting, ...pending]);
        if (unsettled.size >= CATCH_UP_MAX_PENDING_RUNS) return false;
        yield* Ref.update(active, (ids) => new Set([...ids, threadId]));
        return true;
      }),
    );
    if (!admitted) {
      return yield* refuse(
        "busy",
        "Too many catch-ups are still running. Wait for one to finish, then try again.",
      );
    }
    yield* Effect.gen(function* () {
      const { projectId } = yield* managedFolders.ensureScratchProject.pipe(
        Effect.mapError(launchFailed("scratch project")),
      );
      // Launched without a message: the material must be in the folder before the agent's turn.
      yield* threadLaunch
        .launch({
          commandId: CommandId.make(`command:catch-up:${identityKey(identity)}:launch`),
          threadId,
          projectId,
          title: `Catch-up ${formatInstant(identity.from, settings.timeZone)}`,
          titleRenamed: true,
          modelSelection: input.modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
          toolAccess: "read-only",
          workspaceStrategy: { type: "root" },
          createdBy: "user",
          creationSource: "server",
        })
        .pipe(Effect.mapError(launchFailed("create thread")));
      const folder = (yield* threads
        .getThreadShell(threadId)
        .pipe(Effect.mapError(launchFailed("read thread"))))?.worktreePath;
      if (folder == null) return yield* launchFailed("thread folder")();
      yield* writeRecord(folder, {
        from: iso(identity.from),
        to: iso(identity.to),
        timeZone: settings.timeZone,
        coverage: null,
        citations: {},
        origins: [],
        sections: [],
        failure: null,
      }).pipe(Effect.mapError(launchFailed("write run record")));
      yield* Queue.offer(
        jobs,
        collectAndSend({ threadId, identity, folder, settings }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Catch-up collection stopped unexpectedly.", cause),
          ),
          Effect.ensuring(without(threadId)),
        ),
      );
    }).pipe(Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : without(threadId))));
    return { threadId };
  });

  return CatchUpService.of({
    get: Effect.gen(function* () {
      const settings = yield* catchUpSettings;
      if (settings === null || !settings.enabled) return { status: "disabled" as const };
      // The cutoff must be right even when no page was open while a run finished.
      yield* settlePending(settings.pendingRuns);
      const now = (yield* catchUpSettings) ?? settings;
      return {
        status: "ready" as const,
        coveredTo: now.coveredTo,
        problems: catchUpProblems(now),
      };
    }).pipe(Effect.withSpan("CatchUpService.get")),

    start: Effect.fn("CatchUpService.start")(function* (input) {
      const settings = yield* catchUpSettings;
      if (settings === null || !settings.enabled) {
        return yield* refuse("disabled", "Catch-up is turned off on this environment.");
      }
      const problems = catchUpProblems(settings);
      if (problems.length > 0) return yield* refuse("not-configured", problems.join(" "));
      const from = epochSeconds(input.from);
      const to = epochSeconds(input.to);
      const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
      if (from === null || to === null || from >= Math.min(to, now)) {
        return yield* refuse(
          "invalid-window",
          "The window must start before it ends, and before now.",
        );
      }
      if (to - from > CATCH_UP_MAX_WINDOW_DAYS * DAY_SECONDS) {
        return yield* refuse(
          "invalid-window",
          `A catch-up covers at most ${CATCH_UP_MAX_WINDOW_DAYS} days.`,
        );
      }
      const driver =
        (yield* providers.getProviders).find(
          (provider) => provider.instanceId === input.modelSelection.instanceId,
        )?.driver ?? null;
      if (driver === null || !READ_ONLY_THREAD_DRIVERS.has(driver)) {
        return yield* refuse(
          "provider-unsupported",
          "Catch-ups run on Claude or Codex. Pick one as your default model.",
        );
      }
      const identity = { from, to, requestId: input.requestId };
      return yield* starts.withLock(
        catchUpThreadId(identity),
        startLocked(input, identity, settings),
      );
    }),

    drain: Effect.gen(function* () {
      const reached = yield* Deferred.make<void>();
      yield* Queue.offer(jobs, Deferred.succeed(reached, undefined).pipe(Effect.asVoid));
      yield* Deferred.await(reached);
    }),

    getRun: Effect.fn("CatchUpService.getRun")(function* (input) {
      const settings = yield* catchUpSettings;
      if (settings === null || !settings.enabled) return null;
      // A thread that cannot be read has no catch-up to show; the page offers a new one.
      const seen = yield* inspect(input.threadId).pipe(Effect.orElseSucceed(() => null));
      if (seen === null) return null;
      if (settings.pendingRuns.includes(input.threadId)) yield* settle(input.threadId, seen);
      const origins = seen.record?.origins ?? [];
      return {
        threadId: input.threadId,
        state: seen.state,
        from: iso(seen.identity.from),
        to: seen.record?.to ?? iso(seen.identity.to),
        timeZone: seen.record?.timeZone ?? settings.timeZone,
        coverage: seen.record?.coverage ?? null,
        report: seen.report,
        citations: Object.fromEntries(
          Object.entries(seen.record?.citations ?? {}).filter(([, address]) =>
            isCatchUpLinkAllowed(address, origins),
          ),
        ),
        origins,
        failure:
          seen.state === "failed"
            ? (seen.failure ??
              seen.record?.failure ??
              "The agent stopped before it finished the catch-up.")
            : null,
        finishedAt: seen.finishedAt,
      };
    }),
  });
});

export const layer = Layer.effect(CatchUpService, make());
