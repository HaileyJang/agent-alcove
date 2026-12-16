import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  catchUpThreadId,
  type CatchUpSettings,
  type CatchUpStartInput,
  type ServerProvider,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as TwgCli from "../myWork/TwgCli.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { catchUpPrompt } from "./catchUpFiles.ts";
import * as CatchUpService from "./CatchUpService.ts";
import * as SlackGateway from "./SlackGateway.ts";

// 2026-12-10T15:00:00Z, and a window that opened eighteen hours before it.
const NOW = 1_796_914_800;
const FROM = NOW - 18 * 3600;
const iso = (seconds: number) => DateTime.formatIso(DateTime.makeUnsafe(seconds * 1000));
const CHANNEL = "C0000000001";
// The headings a run of this harness asks for: its messages name a ticket, and it has one
// channel and one repository.
const REPORT = [
  "## Needs you (0)",
  "Nothing in this window.",
  "## Tickets (1)",
  "## #team (1)",
  "## Pull requests merged (1)",
  "## Pull requests raised (1)",
].join("\n\n");

type SlackAnswer = Effect.Effect<SlackGateway.SlackPage, SlackGateway.SlackGatewayError>;
const page = (text: string, cursor: string | null = null): SlackAnswer =>
  Effect.succeed({ text, cursor, last: cursor === null });
const slackFails = (message = "The Slack gateway could not be reached."): SlackAnswer =>
  Effect.fail(new SlackGateway.SlackGatewayError({ kind: "failed", message }));
type TwgAnswer = Effect.Effect<TwgCli.TwgOutput, TwgCli.TwgCliError>;
const answer = (value: unknown): TwgAnswer =>
  Effect.succeed({ stdout: JSON.stringify(value), truncated: false });

interface Said {
  readonly ts: string;
  readonly author: string;
  readonly text: string;
  readonly replies?: number;
}
// The gateway's layouts, as slackParse.test.ts records them.
const historyText = (messages: ReadonlyArray<Said>) =>
  [
    `Channel: #team (${CHANNEL})`,
    "",
    ...messages.flatMap((m) => [
      `=== Message from ${m.author} <someone@example.com> (U0AUTHOR01) at 2026-12-10 02:00:09 EST === `,
      `Message TS: ${m.ts}`,
      ...m.text.split("\n").map((line) => `> ${line}`),
      ...(m.replies === undefined
        ? []
        : [`> Thread: ${m.replies} replies (latest: 2026-12-10 02:10:00 EST)`]),
      "",
    ]),
  ].join("\n");
const threadText = (parent: Said, replies: ReadonlyArray<Said>) =>
  [
    `Channel: #team (${CHANNEL})`,
    "",
    "=== THREAD PARENT MESSAGE ===",
    `From: ${parent.author} <someone@example.com> (U0AUTHOR01)`,
    "Time: 2026-12-09 02:00:00 EST",
    `Message TS: ${parent.ts}`,
    ...parent.text.split("\n").map((line) => `> ${line}`),
    "",
    `=== THREAD REPLIES (${replies.length} of ${replies.length} replies) ===`,
    "",
    ...replies.flatMap((reply, index) => [
      `--- Reply ${index + 1} of ${replies.length} ---`,
      `From: ${reply.author} <someone@example.com> (U0AUTHOR02)`,
      "Time: 2026-12-10 02:00:00 EST",
      `Message TS: ${reply.ts}`,
      ...reply.text.split("\n").map((line) => `> ${line}`),
      "",
    ]),
  ].join("\n");
const searchText = (hits: ReadonlyArray<{ readonly ts: string; readonly parent?: string }>) =>
  [
    `# Search Results for: in:<#${CHANNEL}>`,
    "",
    `## Messages (${hits.length} results)`,
    ...hits.flatMap((hit, index) => [
      `### Result ${index + 1} of ${hits.length}`,
      `Channel: #team (ID: ${CHANNEL})`,
      "From: Someone (ID: U0AUTHOR01)",
      "Time: 2026-12-10 02:00:00 EST",
      `Message_ts: ${hit.ts}`,
      `Permalink: [link](https://acme.slack.com/archives/${CHANNEL}/p${hit.ts.replace(".", "")}${
        hit.parent === undefined ? "" : `?thread_ts=${hit.parent}&cid=${CHANNEL}`
      })`,
      "Text: ",
      "",
      "---",
      "",
    ]),
  ].join("\n");

const OLD_PARENT: Said = { ts: "1796800000.000100", author: "Cam Brooks", text: "is staging up?" };
const OLD_EARLY_REPLY: Said = { ts: "1796801000.000150", author: "Dana Reyes", text: "checking" };
const OLD_NEW_REPLY: Said = { ts: "1796860000.000200", author: "Dana Reyes", text: "it is back" };
const BOT: Said = { ts: "1796870000.000300", author: "Deploy Bot", text: "deployed build 9" };
const ASK: Said = {
  ts: "1796871000.000400",
  author: "Dana Reyes",
  text: "!oncall HELP-12 needs eyes, see <https://bitbucket.org/acme/widgets/pull-requests/77|PR 77>",
};
const PARENT: Said = {
  ts: "1796880000.000500",
  author: "Priya Nair",
  text: "ship it?",
  replies: 1,
};
const REPLY: Said = { ts: "1796880100.000600", author: "Cam Brooks", text: "yes" };

const pullRequest = (id: number, at: number, fields: Record<string, unknown> = {}) => ({
  id,
  title: `Change ${id}`,
  description: "",
  state: "MERGED",
  author: { display_name: "Ana Lima" },
  created_on: iso(at),
  updated_on: iso(at),
  source: { branch: { name: `feature/${id}` } },
  ...fields,
});

const SETTINGS: Partial<CatchUpSettings> = {
  enabled: true,
  slackChannels: [{ id: CHANNEL, name: "team", note: "decisions only" }],
  slackIgnoredAuthors: ["deploy bot"],
  repos: ["acme/widgets"],
  pullRequestExcludes: ["renovate"],
  slackUserId: "U0READER01",
  aliases: ["!oncall"],
  slackWorkspaceUrl: "https://acme.slack.com",
  ticketPrefix: "HELP",
  ticketUrlTemplate: "https://tickets.example/browse/{key}",
};

const startInput = (overrides: Partial<CatchUpStartInput> = {}): CatchUpStartInput => ({
  requestId: "request-0001",
  from: iso(FROM),
  to: iso(NOW),
  modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-5" },
  ...overrides,
});

interface FakeThread {
  readonly folder: string;
  readonly sent: Set<string>;
  /** A thread put there by the test counts as having its first message. */
  readonly sentAny: boolean;
  run: { readonly status: string; readonly completedAt: DateTime.Utc | null } | null;
  replies: ReadonlyArray<string>;
}

/** The services around CatchUpService, with real settings and real files in `root`. */
function makeHarness(
  root: string,
  fs: FileSystem.FileSystem,
  catchUp: Partial<CatchUpSettings> = {},
) {
  const state = {
    history: (): SlackAnswer => page(historyText([PARENT, ASK, BOT])),
    search: (): SlackAnswer =>
      page(
        searchText([
          { ts: REPLY.ts, parent: PARENT.ts },
          { ts: ASK.ts },
          { ts: OLD_NEW_REPLY.ts, parent: OLD_PARENT.ts },
        ]),
      ),
    thread: (ts: string): SlackAnswer =>
      ts === OLD_PARENT.ts
        ? page(threadText(OLD_PARENT, [OLD_EARLY_REPLY, OLD_NEW_REPLY]))
        : page(threadText(PARENT, [REPLY])),
    // What the listing of merged pull requests updated since the window opened gives.
    merged: (): TwgAnswer =>
      answer([
        pullRequest(70, NOW - 3600),
        pullRequest(71, NOW - 3000, { title: "chore(deps): renovate lodash" }),
        // Merged before the window; a comment inside it moved its last update.
        pullRequest(72, NOW - 100),
      ]),
    /** When each merged, as its activity says; null for one whose activity does not say. */
    mergeTimes: new Map<number, number | null>([
      [70, NOW - 3600],
      [71, NOW - 3000],
      [72, FROM - 500],
    ]),
    scratch: (): Effect.Effect<void> => Effect.void,
    afterSettingsRead: (): Effect.Effect<void> => Effect.void,
    beforeDispatch: (): Effect.Effect<void> => Effect.void,
    /** Runs after a thread was asked whether its first message exists, before the answer is given. */
    afterMessageCheck: (): Effect.Effect<void> => Effect.void,
    dispatchFails: false,
    /** Why the Slack credential cannot be read; null when it can. */
    credential: null as string | null,
    slackCalls: [] as Array<string>,
    launches: [] as Array<ThreadLaunchService.ThreadLaunchInput>,
    dispatches: [] as Array<
      Parameters<ThreadManagement.ThreadManagementService["Service"]["dispatch"]>[0]
    >,
    threads: new Map<string, FakeThread>(),
  };
  const addThread = Effect.fnUntraced(function* (threadId: string, sentAny = false) {
    const folder = `${root}/thread-${state.threads.size}`;
    yield* fs.makeDirectory(folder, { recursive: true }).pipe(Effect.orDie);
    const thread: FakeThread = { folder, sent: new Set(), sentAny, run: null, replies: [] };
    state.threads.set(threadId, thread);
    return thread;
  });
  /** What the agent did with a run's first message. */
  const agent = (threadId: string, status: string, ...replies: ReadonlyArray<string>) => {
    const thread = state.threads.get(threadId)!;
    thread.run = {
      status,
      completedAt: status === "running" ? null : DateTime.makeUnsafe((NOW + 60) * 1000),
    };
    thread.replies = replies;
  };

  const fakes = Layer.mergeAll(
    Layer.succeed(
      SlackGateway.SlackGateway,
      SlackGateway.SlackGateway.of({
        open: Effect.suspend(() => {
          state.slackCalls.push("open");
          return state.credential === null
            ? Effect.succeed<SlackGateway.SlackReader>({
                readChannel: () =>
                  Effect.suspend(() => {
                    state.slackCalls.push("history");
                    return state.history();
                  }),
                searchChannel: () =>
                  Effect.suspend(() => {
                    state.slackCalls.push("search");
                    return state.search();
                  }),
                readThread: ({ ts }) =>
                  Effect.suspend(() => {
                    state.slackCalls.push(`thread ${ts}`);
                    return state.thread(ts);
                  }),
              })
            : Effect.fail(
                new SlackGateway.SlackGatewayError({
                  kind: "not-set-up",
                  message: state.credential,
                }),
              );
        }),
      }),
    ),
    Layer.succeed(
      TwgCli.TwgCli,
      TwgCli.TwgCli.of({
        run: ({ args }) =>
          Effect.suspend(() => {
            if (args[0] === "pull-requests") {
              return answer({
                data: {
                  pullRequests: [
                    {
                      title: "Change 80",
                      url: "https://bitbucket.org/acme/widgets/pull-requests/80",
                      state: "OPEN",
                    },
                  ],
                },
                meta: { hasMore: false },
              });
            }
            if (args[2] === "query") {
              return args.includes("MERGED")
                ? state.merged()
                : answer([pullRequest(80, NOW - 7200, { state: "OPEN" })]);
            }
            if (args[2] === "activity") {
              const numbers = args.slice(3, args.indexOf("--workspace")).map(Number);
              const items = numbers.map((number) => {
                const mergedAt = state.mergeTimes.get(number) ?? null;
                const opened = { update: { state: "OPEN", date: iso(FROM - 9000) } };
                return {
                  input: String(number),
                  ok: true,
                  data:
                    mergedAt === null
                      ? [opened]
                      : [{ update: { state: "MERGED", date: iso(mergedAt) } }, opened],
                };
              });
              // As twg does: one id is answered with its events alone, several with an item each.
              return answer(items.length === 1 ? items[0]!.data : { items });
            }
            const number = Number(args[3]);
            return answer(
              pullRequest(number, NOW - 3600, {
                state: number === 80 ? "OPEN" : "MERGED",
                participants: [
                  { approved: number === 70, user: { display_name: "Lee Park" } },
                  { approved: false, user: { display_name: "Not Yet" } },
                ],
              }),
            );
          }),
      }),
    ),
    // The real test settings, with a place to stop a read after it was taken.
    Layer.effect(
      ServerSettings.ServerSettingsService,
      Effect.gen(function* () {
        const settings = yield* ServerSettings.ServerSettingsService;
        return {
          ...settings,
          getSettings: settings.getSettings.pipe(Effect.tap(() => state.afterSettingsRead())),
        };
      }),
    ).pipe(
      Layer.provide(
        ServerSettings.ServerSettingsService.layerTest({ catchUp: { ...SETTINGS, ...catchUp } }),
      ),
    ),
    Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed(
        // Only the two fields start reads.
        (["claudeAgent", "codex", "cursor"] as const).map(
          (driver) => ({ instanceId: ProviderInstanceId.make(driver), driver }) as ServerProvider,
        ),
      ),
    }),
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
      namedProjectsRoot: "/projects",
      ensureScratchProject: Effect.suspend(() => state.scratch()).pipe(
        Effect.as({ projectId: ProjectId.make("project:scratch") }),
      ),
    }),
    Layer.mock(ThreadLaunchService.ThreadLaunchService)({
      launch: Effect.fnUntraced(function* (input) {
        state.launches.push(input);
        const threadId = input.threadId!;
        if (!state.threads.has(threadId)) yield* addThread(threadId);
        // start reads the thread back and ignores this result.
        return { threadId, resumed: false } as ThreadLaunchService.ThreadLaunchResult;
      }),
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (threadId) =>
        Effect.sync(() => {
          const thread = state.threads.get(threadId);
          return (
            thread === undefined ? null : { id: threadId, worktreePath: thread.folder }
          ) as never;
        }),
      getThreadRecords: Effect.fnUntraced(function* (threadId, fields, filter) {
        const thread = state.threads.get(threadId);
        const has = (id: string | undefined) =>
          thread !== undefined && id !== undefined && (thread.sentAny || thread.sent.has(id));
        // The run exists once its message was sent; replies belong to that run.
        const runs =
          thread?.run == null || !has(filter?.runForMessageId)
            ? []
            : [{ id: `run:${threadId}`, ...thread.run }];
        const messages = filter?.messageRoles?.includes("assistant")
          ? (thread?.replies ?? []).map((text) => ({ role: "assistant", text }))
          : (filter?.messageIds ?? []).filter(has).map((id) => ({ id }));
        if (filter?.messageIds !== undefined) yield* state.afterMessageCheck();
        return { runs, messages, requested: fields } as never;
      }),
      dispatch: Effect.fnUntraced(function* (command) {
        yield* state.beforeDispatch();
        state.dispatches.push(command);
        if (state.dispatchFails) {
          return yield* new Orchestrator.OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: "refused",
          });
        }
        if (command.type === "message.dispatch") {
          state.threads.get(command.threadId)?.sent.add(command.messageId);
        }
        return {} as never;
      }),
    }),
  );
  return {
    state,
    addThread,
    agent,
    layer: CatchUpService.layer.pipe(Layer.provideMerge(fakes)),
  };
}

const progress = Effect.gen(function* () {
  const { coveredTo, pendingRuns } = (yield* (yield* ServerSettings.ServerSettingsService)
    .getSettings).catchUp;
  return { coveredTo, pendingRuns };
});
const readyOf = (result: Effect.Success<CatchUpService.CatchUpService["Service"]["get"]>) => {
  if (result.status !== "ready") throw new Error("Catch-up is disabled");
  return result;
};

/** A temporary folder for the run's threads, and the clock set to NOW. */
const withHarness = <A, E>(
  catchUp: Partial<CatchUpSettings>,
  use: (
    harness: ReturnType<typeof makeHarness>,
  ) => Effect.Effect<
    A,
    E,
    | CatchUpService.CatchUpService
    | ServerSettings.ServerSettingsService
    | FileSystem.FileSystem
    | Path.Path
  >,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "catch-up-test-" });
    yield* TestClock.setTime(NOW * 1000);
    const harness = makeHarness(root, fs, catchUp);
    return yield* use(harness).pipe(Effect.provide(harness.layer));
  }).pipe(Effect.scoped);

it.layer(NodeServices.layer)("CatchUpService", (it) => {
  it.effect("reads nothing while turned off, unconfigured or asked for a bad window", () =>
    withHarness({ enabled: false }, ({ state }) =>
      Effect.gen(function* () {
        const catchUp = yield* CatchUpService.CatchUpService;
        const settings = yield* ServerSettings.ServerSettingsService;
        const reasonOf = (input: CatchUpStartInput) =>
          catchUp.start(input).pipe(
            Effect.flip,
            Effect.map((error) => error.reason),
          );

        assert.deepEqual(yield* catchUp.get, { status: "disabled" });
        assert.equal(yield* reasonOf(startInput()), "disabled");
        assert.isNull(
          yield* catchUp.getRun({
            threadId: catchUpThreadId({ from: FROM, to: NOW, requestId: "request-0001" }),
          }),
        );

        yield* settings.updateSettings({
          catchUp: { enabled: true, slackWorkspaceUrl: "https://acme.slack.com/archives" },
        });
        assert.lengthOf(readyOf(yield* catchUp.get).problems, 1);
        assert.equal(yield* reasonOf(startInput()), "not-configured");

        yield* settings.updateSettings({
          catchUp: { slackWorkspaceUrl: "https://acme.slack.com" },
        });
        assert.deepEqual(readyOf(yield* catchUp.get).problems, []);
        for (const window of [
          { from: iso(NOW), to: iso(NOW) },
          { from: iso(NOW + 60), to: iso(NOW + 3600) },
          { from: iso(NOW - 15 * 86_400), to: iso(NOW) },
          { from: "yesterday", to: iso(NOW) },
        ]) {
          assert.equal(yield* reasonOf(startInput(window)), "invalid-window");
        }
        assert.equal(
          yield* reasonOf(
            startInput({
              modelSelection: { instanceId: ProviderInstanceId.make("cursor"), model: "auto" },
            }),
          ),
          "provider-unsupported",
        );
        assert.deepEqual([state.slackCalls, state.launches], [[], []]);
      }),
    ),
  );

  it.effect("stages what was written in the window and hands it to a read-only thread", () =>
    withHarness({}, ({ state, agent }) =>
      Effect.gen(function* () {
        const catchUp = yield* CatchUpService.CatchUpService;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { threadId } = yield* catchUp.start(startInput());
        yield* catchUp.drain;

        // The credential is read once for the run, not once for each request.
        assert.deepEqual(
          state.slackCalls.filter((call) => call === "open" || call === "history"),
          ["open", "history"],
        );
        const launch = state.launches[0]!;
        assert.deepEqual(
          [launch.toolAccess, launch.threadId, state.launches.length],
          ["read-only", threadId, 1],
        );
        const folder = state.threads.get(threadId)!.folder;
        const slack = yield* fs.readFileString(path.join(folder, "slack", "team-c0000000001.md"));
        // A thread older than the window is there for its new reply, found by the search.
        assert.include(slack, "## S1 · thread started");
        assert.include(slack, "[context]");
        assert.match(slack, /\[new\] .* Dana Reyes \(U0AUTHOR02\): it is back/);
        assert.match(slack, /\[new\] .* Cam Brooks \(U0AUTHOR02\): yes/);
        assert.notInclude(slack, "Deploy Bot");
        assert.notInclude(slack, "https://acme.slack.com");

        const pullRequests = yield* fs.readFileString(path.join(folder, "pull-requests.md"));
        assert.include(pullRequests, "- P1 · acme/widgets #70 · MERGED");
        assert.include(pullRequests, "approved by Lee Park");
        assert.include(pullRequests, "- P2 · acme/widgets #80 · OPEN");
        assert.include(pullRequests, "the reader is a reviewer: yes");
        assert.include(pullRequests, "- P3 · acme/widgets #77");
        assert.include(pullRequests, "- acme/widgets: #71");
        // Listed by when it merged, not by its last update.
        assert.notInclude(pullRequests, "#72");

        const brief = yield* fs.readFileString(path.join(folder, "catch-up.md"));
        assert.include(brief, "Slack member id U0READER01; group handles !oncall");
        assert.include(brief, "- T1 = HELP-12, named in S2");
        assert.include(brief, "Everything configured was read.");

        const sent = state.dispatches[0]!;
        assert.equal(sent.type === "message.dispatch" ? sent.text : null, catchUpPrompt("brief"));

        assert.equal((yield* catchUp.getRun({ threadId }))?.state, "summarizing");
        agent(threadId, "running");
        assert.equal((yield* catchUp.getRun({ threadId }))?.state, "summarizing");
        const written = REPORT.replace("Nothing in this window.", "- [Dana](#cite-S2)");
        agent(threadId, "completed", "thinking", written);
        const run = (yield* catchUp.getRun({ threadId }))!;
        assert.deepEqual(
          {
            state: run.state,
            report: run.report,
            window: [run.from, run.to],
            citations: run.citations,
            origins: run.origins,
            coverage: run.coverage,
            failure: run.failure,
          },
          {
            state: "finished",
            report: written,
            window: [iso(FROM), iso(NOW)],
            citations: {
              S1: `https://acme.slack.com/archives/${CHANNEL}/p1796800000000100`,
              S2: `https://acme.slack.com/archives/${CHANNEL}/p1796871000000400`,
              S3: `https://acme.slack.com/archives/${CHANNEL}/p1796880000000500`,
              P1: "https://bitbucket.org/acme/widgets/pull-requests/70",
              P2: "https://bitbucket.org/acme/widgets/pull-requests/80",
              P3: "https://bitbucket.org/acme/widgets/pull-requests/77",
              T1: "https://tickets.example/browse/HELP-12",
            },
            origins: ["https://acme.slack.com", "https://bitbucket.org", "https://tickets.example"],
            coverage: {
              complete: true,
              gaps: [],
              notes: [],
              channels: [{ name: "team", messages: 4, threads: 3 }],
              pullRequests: { merged: 1, raised: 1, excluded: 1 },
            },
            failure: null,
          },
        );
      }),
    ),
  );

  it.effect(
    "applies verbosity to future reports without changing past reports or their sources",
    () =>
      withHarness({}, ({ state, agent }) =>
        Effect.gen(function* () {
          const catchUp = yield* CatchUpService.CatchUpService;
          const settings = yield* ServerSettings.ServerSettingsService;
          const first = yield* catchUp.start(startInput());
          yield* settings.updateSettings({ catchUp: { verbosity: "detailed" } });
          yield* catchUp.drain;
          agent(first.threadId, "completed", REPORT);
          const original = yield* catchUp.getRun(first);

          const second = yield* catchUp.start(startInput({ requestId: "request-0002" }));
          yield* catchUp.drain;
          yield* settings.updateSettings({ catchUp: { verbosity: "standard" } });
          const third = yield* catchUp.start(startInput({ requestId: "request-0003" }));
          yield* catchUp.drain;

          const prompts = state.dispatches.flatMap((command) =>
            command.type === "message.dispatch" ? [command.text] : [],
          );
          assert.deepEqual(prompts, [
            catchUpPrompt("brief"),
            catchUpPrompt("detailed"),
            catchUpPrompt("standard"),
          ]);
          assert.equal(new Set(prompts).size, 3);
          assert.equal(original?.report, REPORT);
          assert.deepEqual(yield* catchUp.getRun(first), original);
          for (const run of [second, third]) {
            const current = yield* catchUp.getRun(run);
            assert.deepEqual(current?.coverage, original?.coverage);
            assert.deepEqual(current?.citations, original?.citations);
          }
        }),
      ),
  );

  it.effect("moves the cutoff when a complete run finishes with no page open", () =>
    withHarness({}, ({ agent }) =>
      Effect.gen(function* () {
        const catchUp = yield* CatchUpService.CatchUpService;
        // The window asks for an hour past now; nothing after the collection began was read.
        const { threadId } = yield* catchUp.start(startInput({ to: iso(NOW + 3600) }));
        yield* catchUp.drain;
        assert.deepEqual(yield* progress, { coveredTo: null, pendingRuns: [threadId] });

        // Still being written: it stays pending and the cutoff waits.
        agent(threadId, "running");
        assert.isNull(readyOf(yield* catchUp.get).coveredTo);
        assert.deepEqual((yield* progress).pendingRuns, [threadId]);

        agent(threadId, "completed", REPORT);
        assert.equal(readyOf(yield* catchUp.get).coveredTo, iso(NOW));
        assert.deepEqual(yield* progress, { coveredTo: iso(NOW), pendingRuns: [] });
      }),
    ),
  );

  it.effect("keeps the cutoff through runs that skipped something, failed or were cut off", () =>
    withHarness({}, ({ state, agent, addThread }) =>
      Effect.gen(function* () {
        const catchUp = yield* CatchUpService.CatchUpService;
        const settings = yield* ServerSettings.ServerSettingsService;
        const fs = yield* FileSystem.FileSystem;
        const earlier = NOW - 3600;
        const complete = yield* catchUp.start(startInput({ to: iso(earlier) }));
        yield* catchUp.drain;
        agent(complete.threadId, "completed", REPORT);
        assert.equal(readyOf(yield* catchUp.get).coveredTo, iso(earlier));

        // Each of these ends later than the cutoff and would move it if it counted.
        const states: Array<string | undefined> = [];
        const failures: Array<string | null | undefined> = [];
        const unknownMerges: Array<ReadonlyArray<string> | undefined> = [];
        for (let round = 0; round < 12; round++) {
          const kind = (
            [
              "partial",
              "agent failed",
              "unreadable",
              "not sent",
              "cut off",
              "merge unknown",
            ] as const
          )[round % 6]!;
          state.mergeTimes.set(70, kind === "merge unknown" ? null : NOW - 3600);
          state.search = () => (kind === "partial" ? slackFails() : page(searchText([])));
          state.history = () => (kind === "unreadable" ? slackFails() : page(historyText([ASK])));
          state.credential = kind === "unreadable" && round > 5 ? "No Slack credential." : null;
          state.dispatchFails = kind === "not sent";
          let threadId: ThreadId;
          if (kind === "cut off") {
            // What a restart leaves: listed as pending, material written, no message, no collector.
            const first = state.threads.get(complete.threadId)!;
            threadId = catchUpThreadId({ from: FROM, to: NOW, requestId: `request-cut-${round}` });
            const cutOff = yield* addThread(threadId);
            yield* fs.copyFile(`${first.folder}/run.json`, `${cutOff.folder}/run.json`);
            yield* settings.updateCatchUpProgress((now) => ({
              coveredTo: now.coveredTo,
              pendingRuns: [...now.pendingRuns, threadId],
            }));
          } else {
            threadId = (yield* catchUp.start(startInput({ requestId: `request-10${round}` })))
              .threadId;
            yield* catchUp.drain;
            if (kind === "partial" || kind === "merge unknown") {
              agent(threadId, "completed", REPORT);
            }
            if (kind === "agent failed") agent(threadId, "failed");
          }
          const run = yield* catchUp.getRun({ threadId });
          states.push(run?.state);
          if (kind === "unreadable") failures.push(run?.failure);
          if (kind === "merge unknown") unknownMerges.push(run?.coverage?.gaps);
        }
        assert.deepEqual(states.slice(0, 6), [
          "finished",
          "failed",
          "failed",
          "failed",
          "interrupted",
          "finished",
        ]);
        assert.deepEqual(unknownMerges[0], [
          "acme/widgets: when #70 merged could not be read, so they are not listed.",
        ]);
        // The page says why: once the channel could not be read, once the credential.
        assert.deepEqual(failures, [
          "Slack could not be read. The Slack gateway could not be reached.",
          "Slack could not be read. No Slack credential.",
        ]);
        assert.equal(readyOf(yield* catchUp.get).coveredTo, iso(earlier));
        assert.deepEqual(yield* progress, { coveredTo: iso(earlier), pendingRuns: [] });
      }),
    ),
  );

  it.effect.each([{ order: "together" }, { order: "later first" }] as const)(
    "settles two finished runs on the later end ($order)",
    ({ order }) =>
      withHarness({}, ({ agent }) =>
        Effect.gen(function* () {
          const catchUp = yield* CatchUpService.CatchUpService;
          const ends = [NOW - 7200, NOW - 3600];
          const [early, late] = yield* Effect.forEach(ends, (to, index) =>
            catchUp.start(startInput({ requestId: `request-020${index}`, to: iso(to) })),
          );
          yield* catchUp.drain;
          agent(early!.threadId, "completed", REPORT);
          agent(late!.threadId, "completed", REPORT);
          yield* Effect.forEach(
            order === "together" ? [early!, late!] : [late!, early!],
            ({ threadId }) => catchUp.getRun({ threadId }),
            { concurrency: order === "together" ? "unbounded" : 1 },
          );
          assert.deepEqual(yield* progress, { coveredTo: iso(NOW - 3600), pendingRuns: [] });
        }),
      ),
  );

  it.effect("answers a repeated click with the same run, queued or started", () =>
    withHarness({}, ({ state }) =>
      Effect.gen(function* () {
        const catchUp = yield* CatchUpService.CatchUpService;
        const reading = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        state.history = () =>
          Deferred.succeed(reading, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.andThen(page(historyText([ASK]))),
          );
        const first = yield* catchUp.start(startInput());
        yield* Deferred.await(reading);
        const queued = yield* catchUp.start(startInput({ requestId: "request-0002" }));
        const repeats = yield* Effect.all(
          [catchUp.start(startInput()), catchUp.start(startInput({ requestId: "request-0002" }))],
          { concurrency: 2 },
        );
        assert.deepEqual(
          repeats.map((repeat) => repeat.threadId),
          [first.threadId, queued.threadId],
        );
        assert.notEqual(first.threadId, queued.threadId);
        // One reads Slack, the other waits its turn; the page shows both as collecting.
        assert.deepEqual(
          [
            (yield* catchUp.getRun({ threadId: first.threadId }))?.state,
            (yield* catchUp.getRun({ threadId: queued.threadId }))?.state,
            state.launches.length,
            state.dispatches.length,
            state.slackCalls.filter((call) => call === "history").length,
          ],
          ["collecting", "collecting", 2, 0, 1],
        );

        yield* Deferred.succeed(release, undefined);
        yield* catchUp.drain;
        assert.equal((yield* catchUp.start(startInput())).threadId, first.threadId);
        assert.deepEqual(
          [
            (yield* catchUp.getRun({ threadId: first.threadId }))?.state,
            (yield* catchUp.getRun({ threadId: queued.threadId }))?.state,
            state.launches.length,
            state.dispatches.length,
          ],
          ["summarizing", "summarizing", 2, 2],
        );
      }),
    ),
  );

  it.effect("keeps a run pending when its message goes out while its state is being read", () =>
    withHarness({}, ({ state, agent }) =>
      Effect.gen(function* () {
        const catchUp = yield* CatchUpService.CatchUpService;
        const sending = yield* Deferred.make<void>();
        const send = yield* Deferred.make<void>();
        state.beforeDispatch = () =>
          Deferred.succeed(sending, undefined).pipe(Effect.andThen(Deferred.await(send)));
        const { threadId } = yield* catchUp.start(startInput());
        yield* Deferred.await(sending);

        // Listed as pending and not sent yet: a read of its state now finds no message.
        const checked = yield* Deferred.make<void>();
        const answer = yield* Deferred.make<void>();
        state.afterMessageCheck = () =>
          Deferred.succeed(checked, undefined).pipe(Effect.andThen(Deferred.await(answer)));
        const looking = yield* catchUp.get.pipe(Effect.forkChild);
        yield* Deferred.await(checked);
        // While that read is held, the message goes out and the collector lets go of the run.
        state.afterMessageCheck = () => Effect.void;
        yield* Deferred.succeed(send, undefined);
        yield* catchUp.drain;
        yield* Deferred.succeed(answer, undefined);
        yield* Fiber.join(looking);

        assert.deepEqual((yield* progress).pendingRuns, [threadId]);
        agent(threadId, "completed", REPORT);
        assert.equal(readyOf(yield* catchUp.get).coveredTo, iso(NOW));
      }),
    ),
  );

  it.effect("holds starts that arrive together to the limit", () => {
    const pending = Array.from({ length: 19 }, (_, index) =>
      catchUpThreadId({
        from: FROM,
        to: NOW,
        requestId: `request-4${String(index).padStart(3, "0")}`,
      }),
    );
    return withHarness({ pendingRuns: pending }, ({ state, agent, addThread }) =>
      Effect.gen(function* () {
        const catchUp = yield* CatchUpService.CatchUpService;
        for (const threadId of pending) {
          yield* addThread(threadId, true);
          agent(threadId, "running");
        }
        // Wait until each start has either reached the step that waits or been refused, so
        // neither is still on its way when the first one goes on.
        let placed = 0;
        const both = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        const place = Effect.suspend(() =>
          ++placed === 2 ? Effect.asVoid(Deferred.succeed(both, undefined)) : Effect.void,
        );
        state.scratch = () => place.pipe(Effect.andThen(Deferred.await(go)));
        const starts = yield* Effect.forEach(["request-0001", "request-0002"], (requestId) =>
          catchUp.start(startInput({ requestId })).pipe(
            Effect.result,
            Effect.tap((outcome) => (outcome._tag === "Failure" ? place : Effect.void)),
            Effect.forkChild,
          ),
        );
        yield* Deferred.await(both);
        yield* Deferred.succeed(go, undefined);
        const outcomes = yield* Effect.forEach(starts, (start) => Fiber.join(start));
        assert.deepEqual(outcomes.map((outcome) => outcome._tag).toSorted(), [
          "Failure",
          "Success",
        ]);
        assert.lengthOf(state.launches, 1);
      }),
    );
  });

  it.effect(
    "counts a run that goes from collecting to pending while another start is let in",
    () => {
      const pending = Array.from({ length: 19 }, (_, index) =>
        catchUpThreadId({
          from: FROM,
          to: NOW,
          requestId: `request-5${String(index).padStart(3, "0")}`,
        }),
      );
      return withHarness({ pendingRuns: pending }, ({ state, agent, addThread }) =>
        Effect.gen(function* () {
          const catchUp = yield* CatchUpService.CatchUpService;
          for (const threadId of pending) {
            yield* addThread(threadId, true);
            agent(threadId, "running");
          }
          // The twentieth run is still collecting.
          const reading = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          state.history = () =>
            Deferred.succeed(reading, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(page(historyText([ASK]))),
            );
          yield* catchUp.start(startInput());
          yield* Deferred.await(reading);

          // Another start reads the pending list, on which the twentieth is not yet, and is held.
          let reads = 0;
          const held = yield* Deferred.make<void>();
          const resume = yield* Deferred.make<void>();
          state.afterSettingsRead = () =>
            ++reads === 2
              ? Deferred.succeed(held, undefined).pipe(Effect.andThen(Deferred.await(resume)))
              : Effect.void;
          const second = yield* catchUp
            .start(startInput({ requestId: "request-0002" }))
            .pipe(Effect.result, Effect.forkChild);
          yield* Deferred.await(held);
          state.afterSettingsRead = () => Effect.void;
          // Meanwhile the twentieth is listed as pending, sent, and let go by its collector.
          yield* Deferred.succeed(release, undefined);
          yield* catchUp.drain;
          yield* Deferred.succeed(resume, undefined);

          assert.equal((yield* Fiber.join(second))._tag, "Failure");
          assert.lengthOf(state.launches, 1);
        }),
      );
    },
  );

  it.effect("does not count a run that ended without a report, or one it cannot vouch for", () =>
    withHarness({}, ({ state, agent }) =>
      Effect.gen(function* () {
        const catchUp = yield* CatchUpService.CatchUpService;
        const fs = yield* FileSystem.FileSystem;
        const silent = yield* catchUp.start(startInput());
        yield* catchUp.drain;
        // The agent's turn completed and it wrote nothing, then something that is no report.
        agent(silent.threadId, "completed");
        const run = yield* catchUp.getRun({ threadId: silent.threadId });
        assert.deepEqual(
          [run?.state, run?.failure],
          [
            "failed",
            "The agent finished without writing the report. What it wrote is below; open the thread to ask it again.",
          ],
        );
        // Nor is an apology under a heading, a report that leaves a section out, or one that
        // does not open with what needs the reader.
        for (const reply of [
          "I could not open the files.",
          "## Unable to write the report\n\nThe files were empty.",
          REPORT.replace("## #team (1)", "## Channels (1)"),
          `Here is your catch-up.\n\n## Summary\n\n${REPORT}`,
          "```\n## Unable to write the report\n```",
          // Every heading is there, but as code beside other text: the page would draw none.
          `Done.\n\n\`\`\`\n${REPORT}\n\`\`\``,
        ]) {
          agent(silent.threadId, "completed", reply);
          assert.equal((yield* catchUp.getRun({ threadId: silent.threadId }))?.state, "failed");
        }
        assert.deepEqual(yield* progress, { coveredTo: null, pendingRuns: [] });

        // A report whose record of what was read is gone: shown, but it moves nothing.
        const unknown = yield* catchUp.start(startInput({ requestId: "request-0002" }));
        yield* catchUp.drain;
        yield* fs.writeFileString(`${state.threads.get(unknown.threadId)!.folder}/run.json`, "{");
        agent(unknown.threadId, "completed", REPORT);
        const shown = yield* catchUp.getRun({ threadId: unknown.threadId });
        assert.deepEqual(
          [shown?.state, shown?.coverage, shown?.report],
          ["finished", null, REPORT],
        );
        assert.deepEqual(yield* progress, { coveredTo: null, pendingRuns: [] });

        // A report wrapped in one code fence is read out of it, shown as a report, and counts.
        const fenced = yield* catchUp.start(startInput({ requestId: "request-0003" }));
        yield* catchUp.drain;
        agent(fenced.threadId, "completed", `\`\`\`markdown\n${REPORT}\n\`\`\`\n`);
        const unwrapped = yield* catchUp.getRun({ threadId: fenced.threadId });
        assert.deepEqual([unwrapped?.state, unwrapped?.report], ["finished", REPORT]);
        assert.deepEqual(yield* progress, { coveredTo: iso(NOW), pendingRuns: [] });
      }),
    ),
  );

  it.effect("reads when a lone merged pull request merged", () =>
    withHarness({}, ({ state, agent }) =>
      Effect.gen(function* () {
        const catchUp = yield* CatchUpService.CatchUpService;
        // twg answers for one pull request in another shape than for several.
        state.merged = () => answer([pullRequest(70, NOW - 3600)]);
        const { threadId } = yield* catchUp.start(startInput());
        yield* catchUp.drain;
        agent(threadId, "completed", REPORT);
        const coverage = (yield* catchUp.getRun({ threadId }))?.coverage;
        assert.deepEqual(
          [coverage?.gaps, coverage?.pullRequests.merged, coverage?.complete],
          [[], 1, true],
        );
      }),
    ),
  );

  it.effect("refuses another run while twenty are still unsettled", () => {
    const pending = Array.from({ length: 20 }, (_, index) =>
      catchUpThreadId({
        from: FROM,
        to: NOW,
        requestId: `request-3${String(index).padStart(3, "0")}`,
      }),
    );
    return withHarness({ pendingRuns: pending }, ({ state, agent, addThread }) =>
      Effect.gen(function* () {
        const catchUp = yield* CatchUpService.CatchUpService;
        for (const threadId of pending) {
          yield* addThread(threadId, true);
          agent(threadId, "running");
        }
        const refused = yield* catchUp.start(startInput()).pipe(Effect.flip);
        assert.equal(refused.reason, "busy");
        assert.deepEqual(state.launches, []);

        // One of them ends, however it ends, and there is room again.
        agent(pending[0]!, "failed");
        yield* catchUp.start(startInput());
        assert.lengthOf(state.launches, 1);
      }),
    );
  });
});
