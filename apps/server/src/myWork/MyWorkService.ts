import {
  CommandId,
  MessageId,
  MY_WORK_ISSUE_LIMIT,
  MY_WORK_REVIEW_LIMIT,
  MyWorkStartReviewError,
  myWorkReviewThreadId,
  myWorkReviewThreadTarget,
  type MyWorkGetInput,
  type MyWorkGetReviewInput,
  type MyWorkIssue,
  type MyWorkPullRequest,
  type MyWorkPullRequestRef,
  type MyWorkResult,
  type MyWorkReview,
  type MyWorkSectionError,
  type MyWorkStartReviewInput,
  type MyWorkStartReviewResult,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";

import { READ_ONLY_THREAD_DRIVERS } from "../orchestration-v2/RuntimePolicy.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  diffFromOutput,
  parseAssignedIssues,
  parseReviewRequests,
  reviewPrompt,
  reviewSummaryFile,
  samePullRequest,
  splitReviewReply,
  type ParsedSection,
} from "./myWorkParse.ts";
import * as TwgCli from "./TwgCli.ts";

const CACHE_TTL_MS = 60_000;
const LIST_MAX_BYTES = 4 * 1024 * 1024;
const DETAIL_MAX_BYTES = 2 * 1024 * 1024;
/** A diff beyond this is cut; the review is told so. */
const DIFF_MAX_BYTES = 2 * 1024 * 1024;

const REVIEW_FAILED_STATUSES: ReadonlySet<string> = new Set([
  "failed",
  "interrupted",
  "cancelled",
  "rolled_back",
]);

const REVIEW_SUMMARY_FILE = "pull-request.md";
const REVIEW_DIFF_FILE = "pull-request.diff";

const REVIEW_ARGS = [
  "pull-requests",
  "query",
  "--scope",
  "me",
  "--role",
  "reviewer",
  "--state",
  "open",
  "--limit",
  String(MY_WORK_REVIEW_LIMIT),
  "-o",
  "json",
];
const ISSUE_ARGS = [
  "jira",
  "workitem",
  "query",
  "--jql",
  "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
  "--first",
  String(MY_WORK_ISSUE_LIMIT),
  "-o",
  "json",
];
const pullRequestArgs = (verb: "get" | "diff", ref: MyWorkPullRequestRef) => [
  "bitbucket",
  "pull-requests",
  verb,
  String(ref.number),
  "--workspace",
  ref.workspace,
  "--repo",
  ref.repo,
  ...(verb === "get" ? ["-o", "json"] : []),
];

interface SectionState<T> {
  readonly items: ReadonlyArray<T>;
  readonly truncated: boolean;
  /** When the rows were last read successfully; null before the first good answer. */
  readonly fetchedAt: { readonly iso: string; readonly ms: number } | null;
  readonly error: MyWorkSectionError | null;
  /** When the source was last asked, whether or not it answered. */
  readonly askedAtMs: number | null;
  /** Which read of this list the state comes from; 0 before the first. */
  readonly readNumber: number;
}
const emptySection = <T>(): SectionState<T> => ({
  items: [],
  truncated: false,
  fetchedAt: null,
  error: null,
  askedAtMs: null,
  readNumber: 0,
});
const toWire = <T>(state: SectionState<T>) => ({
  items: state.items,
  truncated: state.truncated,
  fetchedAt: state.fetchedAt?.iso ?? null,
  error: state.error,
});

export class MyWorkService extends Context.Service<
  MyWorkService,
  {
    readonly get: (input: MyWorkGetInput) => Effect.Effect<MyWorkResult>;
    /** Starts a read-only thread that reviews one pull request from the host's review queue. */
    readonly startReview: (
      input: MyWorkStartReviewInput,
    ) => Effect.Effect<MyWorkStartReviewResult, MyWorkStartReviewError>;
    /** Where a review thread's review stands, or null when there is none to show. */
    readonly getReview: (input: MyWorkGetReviewInput) => Effect.Effect<MyWorkReview | null>;
  }
>()("t3/myWork/MyWorkService") {}

const make = Effect.fn("MyWorkService.make")(function* () {
  const twg = yield* TwgCli.TwgCli;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const enabled = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.myWorkEnabled),
    Effect.orElseSucceed(() => false),
  );

  /** One list: answers from the last minute's read, keeps the last good rows when a read fails. */
  const makeSection = Effect.fn("MyWorkService.makeSection")(function* <T>(
    args: ReadonlyArray<string>,
    parse: (stdout: string) => ParsedSection<T> | null,
  ) {
    const state = yield* Ref.make(emptySection<T>());
    const oneAtATime = yield* Semaphore.make(1);
    const readsStarted = yield* Ref.make(0);
    const read = Effect.fn("MyWorkService.readSection")(function* (refresh: boolean) {
      const startedBefore = yield* Ref.get(readsStarted);
      return yield* oneAtATime.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* Ref.get(state);
          const nowMs = yield* Clock.currentTimeMillis;
          // A refresh shares a read that began after it was asked for, never an earlier one.
          const reusable = refresh
            ? current.readNumber > startedBefore
            : current.askedAtMs !== null && nowMs - current.askedAtMs < CACHE_TTL_MS;
          if (reusable) return current;
          const readNumber = yield* Ref.updateAndGet(readsStarted, (count) => count + 1);
          const outcome = yield* twg.run({ args, maxOutputBytes: LIST_MAX_BYTES }).pipe(
            Effect.flatMap((output) => {
              const parsed = output.truncated ? null : parse(output.stdout);
              return parsed === null
                ? Effect.fail<MyWorkSectionError>({
                    kind: "failed",
                    message: "twg returned an answer that could not be read.",
                  })
                : Effect.succeed(parsed);
            }),
            Effect.mapError((error): MyWorkSectionError => ({
              kind: error.kind,
              message: error.message,
            })),
            Effect.match({
              onFailure: (error) => ({ error }),
              onSuccess: (parsed) => ({ parsed }),
            }),
          );
          const askedAt = yield* DateTime.now;
          const askedAtMs = DateTime.toEpochMillis(askedAt);
          const next: SectionState<T> =
            "parsed" in outcome
              ? {
                  items: outcome.parsed.items,
                  truncated: outcome.parsed.truncated,
                  fetchedAt: { iso: DateTime.formatIso(askedAt), ms: askedAtMs },
                  error: null,
                  askedAtMs,
                  readNumber,
                }
              : { ...current, error: outcome.error, askedAtMs, readNumber };
          yield* Ref.set(state, next);
          return next;
        }),
      );
    });
    return { read };
  });

  // One start per request at a time: a repeat waits, then finds what the first one did.
  const reviewStarts = yield* KeyedLock.make<string>();
  const reviews = yield* makeSection<MyWorkPullRequest>(REVIEW_ARGS, parseReviewRequests);
  const issues = yield* makeSection<MyWorkIssue>(ISSUE_ARGS, parseAssignedIssues);

  const reviewMessageId = (requestId: string) =>
    MessageId.make(`message:my-work-review:${requestId}`);
  const refuse = (reason: MyWorkStartReviewError["reason"], message: string) =>
    new MyWorkStartReviewError({ reason, message });
  const launchFailed = (step: string) => () =>
    refuse("launch-failed", `The review thread could not be started (${step}).`);

  /** Only a read that succeeded within the last minute may vouch for a pull request. */
  const requireInQueue = Effect.fn("MyWorkService.requireInQueue")(function* (
    ref: MyWorkPullRequestRef,
  ) {
    const holds = (state: SectionState<MyWorkPullRequest>) =>
      state.items.some((item) => samePullRequest(item, ref));
    const cached = yield* reviews.read(false);
    const nowMs = yield* Clock.currentTimeMillis;
    if (
      cached.error === null &&
      cached.fetchedAt !== null &&
      nowMs - cached.fetchedAt.ms < CACHE_TTL_MS &&
      holds(cached)
    ) {
      return;
    }
    const fresh = yield* reviews.read(true);
    if (fresh.error !== null) {
      return yield* refuse(
        "queue-unavailable",
        `Your review queue could not be read: ${fresh.error.message} Try again.`,
      );
    }
    if (!holds(fresh)) {
      return yield* refuse(
        "not-in-queue",
        "This pull request is no longer in your review queue. Refresh the list.",
      );
    }
  });

  const fetchReviewFiles = Effect.fn("MyWorkService.fetchReviewFiles")(function* (
    ref: MyWorkPullRequestRef,
  ) {
    const failed = (what: string) => (error: TwgCli.TwgCliError) =>
      refuse("fetch-failed", `The pull request's ${what} could not be read: ${error.message}`);
    const [detail, diffOutput] = yield* Effect.all(
      [
        twg
          .run({ args: pullRequestArgs("get", ref), maxOutputBytes: DETAIL_MAX_BYTES })
          .pipe(Effect.mapError(failed("details"))),
        twg
          .run({ args: pullRequestArgs("diff", ref), maxOutputBytes: DIFF_MAX_BYTES })
          .pipe(Effect.mapError(failed("diff"))),
      ],
      { concurrency: 2 },
    );
    const diff = diffFromOutput(diffOutput.stdout);
    const summary = detail.truncated
      ? null
      : reviewSummaryFile({ ref, detailStdout: detail.stdout, diffCut: diffOutput.truncated });
    if (diff === null || summary === null) {
      return yield* refuse(
        "fetch-failed",
        "twg returned a pull request that could not be read. Try again.",
      );
    }
    return { summary, diff };
  });

  const startLockedReview = Effect.fn("MyWorkService.startLockedReview")(function* (
    input: MyWorkStartReviewInput,
  ) {
    const ref = input.pullRequest;
    if (!(yield* enabled)) {
      return yield* refuse("disabled", "My work is turned off on this environment.");
    }
    const driver =
      (yield* providers.getProviders).find(
        (provider) => provider.instanceId === input.modelSelection.instanceId,
      )?.driver ?? null;
    if (driver === null || !READ_ONLY_THREAD_DRIVERS.has(driver)) {
      return yield* refuse(
        "provider-unsupported",
        "Reviews run on Claude or Codex. Pick one as your default model.",
      );
    }

    // Everything a retry needs is derived from the request, so it lands on the same thread.
    const threadId = myWorkReviewThreadId(ref, input.requestId);
    const messageId = reviewMessageId(input.requestId);
    const existing = yield* threads
      .getThreadShell(threadId)
      .pipe(Effect.mapError(launchFailed("read thread")));
    if (existing !== null) {
      const sent = yield* threads
        .getThreadRecords(threadId, ["messages"], { messageIds: [messageId] })
        .pipe(
          Effect.map((records) => records.messages.some((message) => message.id === messageId)),
          Effect.mapError(launchFailed("read thread")),
        );
      if (sent) return { threadId };
    }

    yield* requireInQueue(ref);
    const files = yield* fetchReviewFiles(ref);

    const { projectId } = yield* managedFolders.ensureScratchProject.pipe(
      Effect.mapError(launchFailed("scratch project")),
    );
    // Launched without a message: the files must be in the folder before the agent's first turn.
    yield* threadLaunch
      .launch({
        commandId: CommandId.make(`command:my-work-review:${input.requestId}:launch`),
        threadId,
        projectId,
        title: `Review ${ref.repo} #${ref.number}`,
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
    yield* Effect.all([
      fs.writeFileString(path.join(folder, REVIEW_SUMMARY_FILE), files.summary),
      fs.writeFileString(path.join(folder, REVIEW_DIFF_FILE), files.diff),
    ]).pipe(Effect.mapError(launchFailed("write review files")));

    yield* threads
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`command:my-work-review:${input.requestId}:message`),
        threadId,
        messageId,
        text: reviewPrompt(ref),
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "server",
      })
      .pipe(Effect.mapError(launchFailed("send first message")));
    return { threadId };
  });

  return MyWorkService.of({
    get: Effect.fn("MyWorkService.get")(function* (input) {
      if (!(yield* enabled)) return { status: "disabled" };
      const refresh = input.refresh === true;
      const [reviewState, issueState] = yield* Effect.all(
        [reviews.read(refresh), issues.read(refresh)],
        { concurrency: 2 },
      );
      return { status: "ready", reviews: toWire(reviewState), issues: toWire(issueState) };
    }),

    startReview: Effect.fn("MyWorkService.startReview")((input) =>
      reviewStarts.withLock(input.requestId, startLockedReview(input)),
    ),

    getReview: Effect.fn("MyWorkService.getReview")(function* (input) {
      const target = myWorkReviewThreadTarget(input.threadId);
      if (target === null || !(yield* enabled)) return null;
      const read = Effect.gen(function* () {
        if ((yield* threads.getThreadShell(input.threadId)) === null) return null;
        // The review is the run of the first message, whatever was asked in the thread later.
        const { runs } = yield* threads.getThreadRecords(input.threadId, ["runs"], {
          runForMessageId: reviewMessageId(target.requestId),
        });
        const run = runs[0];
        if (run === undefined) return null;
        const finishedAt = run.completedAt === null ? null : DateTime.formatIso(run.completedAt);
        if (run.status !== "completed") {
          return {
            state: REVIEW_FAILED_STATUSES.has(run.status)
              ? ("failed" as const)
              : ("running" as const),
            decision: null,
            report: "",
            finishedAt,
          };
        }
        const { messages } = yield* threads.getThreadRecords(input.threadId, ["messages"], {
          messageRunIds: [run.id],
          messageRoles: ["assistant"],
        });
        return {
          state: "finished" as const,
          ...splitReviewReply(messages.at(-1)?.text ?? ""),
          finishedAt,
        };
      });
      // A thread that cannot be read has no review to show; the page offers a new one.
      return yield* read.pipe(Effect.orElseSucceed(() => null));
    }),
  });
});

export const layer = Layer.effect(MyWorkService, make());
