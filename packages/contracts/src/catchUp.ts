import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

/** The longest window one catch-up may cover. */
export const CATCH_UP_MAX_WINDOW_DAYS = 14;
/** Runs whose outcome the server has not recorded yet; a start is refused beyond this. */
export const CATCH_UP_MAX_PENDING_RUNS = 20;
export const CATCH_UP_DEFAULT_TIME_ZONE = "America/New_York";
/**
 * The host's variable that holds its account's Slack credential. Only the server's Slack reader
 * uses it; a read-only thread's process is started without it.
 */
export const CATCH_UP_SLACK_CREDENTIAL_VARIABLE = "INTEGRATIONS_SERVICE_MCP_AUTH_HEADER";

const SLACK_CHANNEL_ID = /^[A-Z0-9]{9,12}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
const REPOSITORY = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const Line = Schema.String.check(Schema.isMaxLength(300));

export const CatchUpSlackChannel = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(SLACK_CHANNEL_ID)),
  /** As shown in the report, without the `#`. */
  name: Schema.String.check(Schema.isMaxLength(80)),
  /** What to look for in this channel, such as "only items relevant to the team". */
  note: Line,
});
export type CatchUpSlackChannel = typeof CatchUpSlackChannel.Type;

export const CatchUpVerbosity = Schema.Literals(["brief", "standard", "detailed"]);
export type CatchUpVerbosity = typeof CatchUpVerbosity.Type;

const Repositories = Schema.Array(Schema.String.check(Schema.isPattern(REPOSITORY)));
const empty = <A>(): Effect.Effect<ReadonlyArray<A>> => Effect.succeed([]);

/** What a catch-up reads and how it reports. Everyone who can view the environment sees the result. */
const catchUpSettingsFields = {
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  verbosity: CatchUpVerbosity.pipe(Schema.withDecodingDefault(Effect.succeed("brief"))),
  /** IANA zone for the presets and every time shown. */
  timeZone: Schema.String.pipe(
    Schema.withDecodingDefault(Effect.succeed(CATCH_UP_DEFAULT_TIME_ZONE)),
  ),
  slackChannels: Schema.Array(CatchUpSlackChannel).pipe(Schema.withDecodingDefault(empty())),
  /** Display names whose messages are left out of the staged material, such as bots. */
  slackIgnoredAuthors: Schema.Array(Line).pipe(Schema.withDecodingDefault(empty())),
  /** `workspace/repo` on Bitbucket Cloud. */
  repos: Repositories.pipe(Schema.withDecodingDefault(empty())),
  /** A pull request whose title, author or source branch contains one of these is left out. */
  pullRequestExcludes: Schema.Array(Line).pipe(Schema.withDecodingDefault(empty())),
  /** The reader's Slack member id; mentions of it need them. */
  slackUserId: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** Group handles the reader answers to, such as `!oncall`. */
  aliases: Schema.Array(Line).pipe(Schema.withDecodingDefault(empty())),
  /** The workspace's `https` origin; thread links are built on it. */
  slackWorkspaceUrl: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** Ticket keys start with this, such as `HELP`; empty leaves tickets out. */
  ticketPrefix: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** `https` address of a ticket, with `{key}` where its key goes. */
  ticketUrlTemplate: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
};

export const CatchUpSettings = Schema.Struct({
  ...catchUpSettingsFields,
  /** Server-owned: the end of the newest catch-up that finished and missed nothing. */
  coveredTo: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  /** Server-owned: runs whose first message was sent and whose outcome is not recorded yet. */
  pendingRuns: Schema.Array(ThreadId).pipe(Schema.withDecodingDefault(empty())),
}).pipe(Schema.withDecodingDefault(Effect.succeed({})));
export type CatchUpSettings = typeof CatchUpSettings.Type;

/** What a client may change; the two server-owned values are not in it. */
export const CatchUpSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  verbosity: Schema.optionalKey(CatchUpVerbosity),
  timeZone: Schema.optionalKey(Schema.String),
  slackChannels: Schema.optionalKey(Schema.Array(CatchUpSlackChannel)),
  slackIgnoredAuthors: Schema.optionalKey(Schema.Array(Line)),
  repos: Schema.optionalKey(Repositories),
  pullRequestExcludes: Schema.optionalKey(Schema.Array(Line)),
  slackUserId: Schema.optionalKey(Schema.String),
  aliases: Schema.optionalKey(Schema.Array(Line)),
  slackWorkspaceUrl: Schema.optionalKey(Schema.String),
  ticketPrefix: Schema.optionalKey(Schema.String),
  ticketUrlTemplate: Schema.optionalKey(Schema.String),
});
export type CatchUpSettingsPatch = typeof CatchUpSettingsPatch.Type;

const parseUrl = (value: string): URL | null => {
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

/** The origin of a workspace address that is nothing but an `https` origin, else null. */
export function catchUpSlackOrigin(workspaceUrl: string): string | null {
  const url = parseUrl(workspaceUrl.trim());
  if (url === null || url.protocol !== "https:" || url.username !== "" || url.password !== "") {
    return null;
  }
  if (url.port !== "" || url.pathname !== "/" || url.search !== "" || url.hash !== "") return null;
  return url.origin;
}

/** The address of ticket `key` from a template that is `https` and holds `{key}` in its path. */
export function catchUpTicketUrl(template: string, key: string): string | null {
  const probe = parseUrl(template.trim().replaceAll("{key}", "KEY-1"));
  if (
    probe === null ||
    probe.protocol !== "https:" ||
    probe.username !== "" ||
    probe.password !== ""
  ) {
    return null;
  }
  const [path = ""] = template.trim().slice(probe.origin.length).split(/[?#]/);
  if (!path.includes("{key}") || !/^[A-Z][A-Z0-9]*-[0-9]{1,7}$/.test(key)) return null;
  return template.trim().replaceAll("{key}", key);
}

/** Whether a cited address may become a link: `https`, no user info, an origin the run named. */
export function isCatchUpLinkAllowed(address: string, origins: ReadonlyArray<string>): boolean {
  const url = parseUrl(address);
  return (
    url !== null &&
    url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    origins.includes(url.origin)
  );
}

const THREAD_PREFIX = "thread:catch-up:";

/** The id of a catch-up's thread. It names the window, so earlier runs can be listed from threads. */
export function catchUpThreadId(input: {
  /** Epoch seconds. */
  readonly from: number;
  readonly to: number;
  readonly requestId: string;
}): ThreadId {
  return ThreadId.make(`${THREAD_PREFIX}${input.from}:${input.to}:${input.requestId}`);
}

/** What `catchUpThreadId` put into a thread id, or null for any other thread. */
export function catchUpThreadWindow(
  threadId: string,
): { readonly from: number; readonly to: number; readonly requestId: string } | null {
  if (!threadId.startsWith(THREAD_PREFIX)) return null;
  const [from, to, requestId, ...rest] = threadId.slice(THREAD_PREFIX.length).split(":");
  if (
    from === undefined ||
    to === undefined ||
    requestId === undefined ||
    rest.length > 0 ||
    !/^[1-9][0-9]{9}$/.test(from) ||
    !/^[1-9][0-9]{9}$/.test(to) ||
    !REQUEST_ID.test(requestId)
  ) {
    return null;
  }
  return { from: Number(from), to: Number(to), requestId };
}

export const CatchUpRunState = Schema.Literals([
  "collecting",
  "summarizing",
  "finished",
  "failed",
  "interrupted",
]);
export type CatchUpRunState = typeof CatchUpRunState.Type;

/**
 * What a run read. `complete` is false as soon as anything was skipped; `gaps` says what. `notes`
 * are what the reader should know that skipped nothing, such as long messages that were shortened.
 */
export const CatchUpCoverage = Schema.Struct({
  complete: Schema.Boolean,
  gaps: Schema.Array(Schema.String),
  notes: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(empty())),
  channels: Schema.Array(
    Schema.Struct({ name: Schema.String, messages: Schema.Int, threads: Schema.Int }),
  ),
  pullRequests: Schema.Struct({
    merged: Schema.Int,
    raised: Schema.Int,
    excluded: Schema.Int,
  }),
});
export type CatchUpCoverage = typeof CatchUpCoverage.Type;

export const CatchUpRun = Schema.Struct({
  threadId: ThreadId,
  state: CatchUpRunState,
  from: Schema.String,
  /** Where collection stopped: the requested end, or the start of the run when that was earlier. */
  to: Schema.String,
  timeZone: Schema.String,
  /** Null until collection ends. */
  coverage: Schema.NullOr(CatchUpCoverage),
  /** The agent's Markdown. A link to `#cite-<id>` points at `citations[id]`. */
  report: Schema.String,
  citations: Schema.Record(Schema.String, Schema.String),
  /** The only origins a citation of this run may link to. */
  origins: Schema.Array(Schema.String),
  failure: Schema.NullOr(Schema.String),
  finishedAt: Schema.NullOr(Schema.String),
});
export type CatchUpRun = typeof CatchUpRun.Type;

/** `disabled` until the host owner turns Catch-up on. `problems` are what stops a run. */
export const CatchUpResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("disabled") }),
  Schema.Struct({
    status: Schema.Literal("ready"),
    /** Where "since last catch-up" starts; null before the first complete run. */
    coveredTo: Schema.NullOr(Schema.String),
    problems: Schema.Array(Schema.String),
  }),
]);
export type CatchUpResult = typeof CatchUpResult.Type;

export const CatchUpStartInput = Schema.Struct({
  /** Names this click. The same id with the same window returns the same run. */
  requestId: Schema.String.check(Schema.isPattern(REQUEST_ID)),
  /** ISO instants. */
  from: Schema.String,
  to: Schema.String,
  /** The model a new thread would use. Only Claude and Codex can write a catch-up. */
  modelSelection: ModelSelection,
});
export type CatchUpStartInput = typeof CatchUpStartInput.Type;

export const CatchUpStartResult = Schema.Struct({ threadId: ThreadId });
export type CatchUpStartResult = typeof CatchUpStartResult.Type;

export class CatchUpStartError extends Schema.TaggedError<CatchUpStartError>()(
  "CatchUpStartError",
  {
    reason: Schema.Literals([
      "disabled",
      "not-configured",
      "invalid-window",
      "provider-unsupported",
      "busy",
      "launch-failed",
    ]),
    message: Schema.String,
  },
) {}

export const CatchUpGetRunInput = Schema.Struct({ threadId: ThreadId });
export type CatchUpGetRunInput = typeof CatchUpGetRunInput.Type;
