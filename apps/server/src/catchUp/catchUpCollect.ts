import type { CatchUpSlackChannel } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { parseReviewRequests } from "../myWork/myWorkParse.ts";
import type * as TwgCli from "../myWork/TwgCli.ts";
import type * as SlackGateway from "./SlackGateway.ts";
import {
  parseChannelHistory,
  parseSearch,
  parseThread,
  type SlackMessage,
  slackTsSeconds,
} from "./slackParse.ts";

/** Epoch seconds; `from` is inside the window and `to` is not. */
export interface CatchUpWindow {
  readonly from: number;
  readonly to: number;
}

export interface CollectedMessage extends SlackMessage {
  /** Written inside the window; the others are context from the same thread. */
  readonly inWindow: boolean;
}

export interface CollectedThread {
  readonly parentTs: string;
  readonly messages: ReadonlyArray<CollectedMessage>;
}

export interface CollectedChannel {
  readonly channel: CatchUpSlackChannel;
  readonly threads: ReadonlyArray<CollectedThread>;
  /** What was skipped in this channel, one sentence each. */
  readonly gaps: ReadonlyArray<string>;
  /** Null when the channel was read; else why its history could not be. */
  readonly unreadable: string | null;
}

const HISTORY_PAGES = 30;
const SEARCH_PAGES = 150;
const THREAD_PAGES = 5;
const THREADS_PER_CHANNEL = 400;
const DAY = 86_400;

const isoDay = (seconds: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(seconds * 1000)).slice(0, 10);
const isoInstant = (seconds: number) => DateTime.formatIso(DateTime.makeUnsafe(seconds * 1000));

/**
 * Every page of one read. `cut` says why pages may be missing: the cap was reached, or the last
 * answer named no next page and did not say it was the last.
 */
const readPages = Effect.fnUntraced(function* <E>(
  read: (cursor: string | undefined) => Effect.Effect<SlackGateway.SlackPage, E>,
  maxPages: number,
) {
  const texts: Array<string> = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const answer = yield* read(cursor);
    texts.push(answer.text);
    if (answer.cursor === null) {
      return { texts, cut: answer.last ? null : ("unclear" as const) };
    }
    cursor = answer.cursor;
  }
  return { texts, cut: "capped" as const };
});
const UNCLEAR = "the gateway did not say whether more follows, so some may be missing";

/**
 * One channel's threads with activity in the window. History gives the messages written in it;
 * the search gives replies by their own time, so a thread counts however old its parent is.
 */
export const collectChannel = Effect.fn("catchUp.collectChannel")(function* (
  slack: SlackGateway.SlackReader,
  channel: CatchUpSlackChannel,
  window: CatchUpWindow,
) {
  const gaps: Array<string> = [];
  const inWindow = (ts: string) =>
    slackTsSeconds(ts) >= window.from && slackTsSeconds(ts) < window.to;
  const name = `#${channel.name}`;

  const history = yield* readPages(
    (cursor) =>
      slack.readChannel({ channelId: channel.id, oldest: window.from, latest: window.to, cursor }),
    HISTORY_PAGES,
  ).pipe(Effect.result);
  if (history._tag === "Failure") {
    return {
      channel,
      threads: [],
      gaps: [`${name} could not be read: ${history.failure.message}`],
      unreadable: history.failure.message,
    } satisfies CollectedChannel;
  }
  if (history.success.cut === "capped") {
    gaps.push(`${name}: only the first ${HISTORY_PAGES * 100} messages were read.`);
  }
  if (history.success.cut === "unclear") gaps.push(`${name} messages: ${UNCLEAR}.`);
  const parsedHistory = history.success.texts.map(parseChannelHistory);
  const topLevel = parsedHistory.flatMap((page) => page.messages).filter((m) => inWindow(m.ts));

  // Days are compared in the account's zone, so the search reaches two days past each end.
  const search = yield* readPages(
    (cursor) =>
      slack.searchChannel({
        channelId: channel.id,
        after: isoDay(window.from - 2 * DAY),
        before: isoDay(window.to + 2 * DAY),
        cursor,
      }),
    SEARCH_PAGES,
  ).pipe(Effect.result);
  const repliesByParent = new Map<string, Set<string>>();
  let unreadable = parsedHistory.reduce((count, page) => count + page.unreadable, 0);
  if (search._tag === "Failure") {
    gaps.push(`${name}: threads that started before the window were not checked for new replies.`);
  } else {
    if (search.success.cut === "capped") {
      gaps.push(`${name}: the search for replies stopped after ${SEARCH_PAGES * 20} results.`);
    }
    if (search.success.cut === "unclear") gaps.push(`${name} search for replies: ${UNCLEAR}.`);
    for (const page of search.success.texts.map((text) => parseSearch(text, channel.id))) {
      unreadable += page.unreadable;
      for (const hit of page.hits) {
        if (hit.threadTs === null || !inWindow(hit.ts)) continue;
        const replies = repliesByParent.get(hit.threadTs) ?? new Set<string>();
        replies.add(hit.ts);
        repliesByParent.set(hit.threadTs, replies);
      }
    }
  }

  const alone = topLevel.filter((m) => m.replyCount === 0 && !repliesByParent.has(m.ts));
  const parents = [
    ...new Set([
      ...topLevel.filter((m) => m.replyCount > 0).map((m) => m.ts),
      ...repliesByParent.keys(),
    ]),
  ].toSorted();
  if (parents.length > THREADS_PER_CHANNEL) {
    gaps.push(`${name}: ${parents.length - THREADS_PER_CHANNEL} threads were not read.`);
  }
  let failedThreads = 0;
  let shortThreads = 0;
  const read = yield* Effect.forEach(
    parents.slice(-THREADS_PER_CHANNEL),
    Effect.fnUntraced(function* (parentTs) {
      const pages = yield* readPages(
        (cursor) => slack.readThread({ channelId: channel.id, ts: parentTs, cursor }),
        THREAD_PAGES,
      ).pipe(Effect.result);
      if (pages._tag === "Failure") {
        failedThreads += 1;
        // The first message is still known when it was written in the window.
        const parent = topLevel.find((m) => m.ts === parentTs);
        return parent === undefined
          ? []
          : [{ parentTs, messages: [{ ...parent, inWindow: true }] }];
      }
      const parsed = pages.success.texts.map(parseThread);
      unreadable += parsed.reduce((count, page) => count + page.unreadable, 0);
      const byTs = new Map(parsed.flatMap((page) => page.messages).map((m) => [m.ts, m]));
      const found = repliesByParent.get(parentTs) ?? new Set<string>();
      if (pages.success.cut !== null || [...found].some((ts) => !byTs.has(ts))) shortThreads += 1;
      const messages = [...byTs.values()]
        .toSorted((a, b) => slackTsSeconds(a.ts) - slackTsSeconds(b.ts))
        .map((m) => ({ ...m, inWindow: inWindow(m.ts) }));
      return messages.some((m) => m.inWindow) ? [{ parentTs, messages }] : [];
    }),
    { concurrency: 4 },
  );
  if (failedThreads > 0) gaps.push(`${name}: ${failedThreads} threads could not be read.`);
  if (shortThreads > 0) gaps.push(`${name}: ${shortThreads} threads may be missing replies.`);
  if (unreadable > 0) gaps.push(`${name}: ${unreadable} messages could not be read.`);

  const threads: Array<CollectedThread> = [
    ...read.flat(),
    ...alone.map((m) => ({ parentTs: m.ts, messages: [{ ...m, inWindow: true }] })),
  ].toSorted((a, b) => slackTsSeconds(a.parentTs) - slackTsSeconds(b.parentTs));
  return { channel, threads, gaps, unreadable: null } satisfies CollectedChannel;
});

export interface CollectedPullRequest {
  readonly workspace: string;
  readonly repo: string;
  readonly number: number;
  readonly title: string;
  readonly author: string;
  readonly state: string;
  /** When it merged, was raised, or for one named in Slack was last updated. */
  readonly at: string;
  readonly sourceBranch: string;
  readonly description: string;
  /** Null when the detail could not be read. */
  readonly approvers: ReadonlyArray<string> | null;
  /** Null when the reader's review queue could not be read. */
  readonly youReview: boolean | null;
}

export interface CollectedPullRequests {
  readonly merged: ReadonlyArray<CollectedPullRequest>;
  readonly raised: ReadonlyArray<CollectedPullRequest>;
  /** Named in Slack, in a configured repository, and in neither list above. */
  readonly referenced: ReadonlyArray<CollectedPullRequest>;
  /** Named in Slack the same way, but the lookup gave nothing. */
  readonly unresolved: ReadonlyArray<{ readonly repo: string; readonly number: number }>;
  readonly excluded: ReadonlyArray<{ readonly repo: string; readonly number: number }>;
  readonly gaps: ReadonlyArray<string>;
}

const Text = Schema.optionalKey(Schema.NullOr(Schema.String));
const PullRequestRow = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  state: Text,
  description: Text,
  created_on: Text,
  updated_on: Text,
  author: Schema.optionalKey(Schema.NullOr(Schema.Struct({ display_name: Text }))),
  source: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        branch: Schema.optionalKey(Schema.NullOr(Schema.Struct({ name: Text }))),
      }),
    ),
  ),
  participants: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          approved: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
          user: Schema.optionalKey(Schema.NullOr(Schema.Struct({ display_name: Text }))),
        }),
      ),
    ),
  ),
});
const decodeRows = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Unknown)));
const decodeRow = Schema.decodeUnknownOption(PullRequestRow);
const decodeDetail = Schema.decodeUnknownOption(Schema.fromJsonString(PullRequestRow));
const ActivityEvents = Schema.Array(
  Schema.Struct({
    update: Schema.optionalKey(Schema.NullOr(Schema.Struct({ state: Text, date: Text }))),
  }),
);
// With several ids twg answers one item for each; with one id it answers that one's events bare.
const ActivityAnswer = Schema.Union([
  ActivityEvents,
  Schema.Struct({
    items: Schema.Array(
      Schema.Struct({
        input: Schema.optionalKey(Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))),
        ok: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
        data: Schema.optionalKey(Schema.NullOr(ActivityEvents)),
      }),
    ),
  }),
]);
const decodeActivity = Schema.decodeUnknownOption(Schema.fromJsonString(ActivityAnswer));

const LIST_LIMIT = 50;
const QUEUE_LIMIT = 200;
const ACTIVITY_BATCH = 10;
// A pull request's newest updates; the merge is the last one it can have.
const ACTIVITY_EVENTS = 5;
const LIST_BYTES = 16 * 1024 * 1024;
const DETAIL_BYTES = 4 * 1024 * 1024;
const REFERENCED_LIMIT = 20;
const DESCRIPTION_CHARS = 500;
const PULL_REQUEST_LINK =
  /https:\/\/bitbucket\.org\/([A-Za-z0-9_][A-Za-z0-9._-]*)\/([A-Za-z0-9_][A-Za-z0-9._-]*)\/pull-requests\/([1-9][0-9]{0,9})/g;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

function toPullRequest(
  repository: string,
  row: typeof PullRequestRow.Type,
  at: string,
): CollectedPullRequest {
  const [workspace = "", repo = ""] = repository.split("/");
  return {
    workspace,
    repo,
    number: row.id,
    title: oneLine(row.title),
    author: row.author?.display_name ?? "unknown",
    state: (row.state ?? "unknown").toUpperCase(),
    at,
    sourceBranch: row.source?.branch?.name ?? "",
    description: oneLine(row.description ?? "").slice(0, DESCRIPTION_CHARS),
    approvers:
      row.participants == null
        ? null
        : row.participants.flatMap((p) =>
            p.approved === true ? [p.user?.display_name ?? "unknown"] : [],
          ),
    youReview: null,
  };
}

/**
 * The pull requests of the configured repositories: merged in the window, raised in it and still
 * open, and those Slack named. A pull request matching an exclude word is only counted.
 */
export const collectPullRequests = Effect.fn("catchUp.collectPullRequests")(function* (
  twg: TwgCli.TwgCli["Service"],
  input: {
    readonly repos: ReadonlyArray<string>;
    readonly excludes: ReadonlyArray<string>;
    readonly window: CatchUpWindow;
    /** Everything staged from Slack, searched for pull request links. */
    readonly slackText: string;
  },
) {
  const { window } = input;
  const gaps: Array<string> = [];
  const excluded: Array<{ repo: string; number: number }> = [];
  const words = input.excludes.map((word) => word.trim().toLowerCase()).filter((w) => w !== "");
  const isExcluded = (pr: CollectedPullRequest) =>
    words.some((word) =>
      [pr.title, pr.author, pr.sourceBranch].some((field) => field.toLowerCase().includes(word)),
    );
  const seconds = (iso: string | null | undefined) => {
    const ms = iso == null ? Number.NaN : Date.parse(iso);
    return Number.isNaN(ms) ? null : ms / 1000;
  };
  const within = (at: number) => at >= window.from && at < window.to;

  /** The rows of one listing since the window opened; a row that cannot be read is a gap. */
  const list = Effect.fnUntraced(function* (
    repository: string,
    state: "MERGED" | "OPEN",
    since: "--updated-since" | "--created-since",
  ) {
    const [workspace = "", repo = ""] = repository.split("/");
    const args = [
      "bitbucket",
      "pull-requests",
      "query",
      "--workspace",
      workspace,
      "--repo",
      repo,
      "--state",
      state,
      since,
      isoInstant(window.from),
      "--limit",
      String(LIST_LIMIT),
      "-o",
      "json",
    ];
    const output = yield* twg.run({ args, maxOutputBytes: LIST_BYTES }).pipe(Effect.result);
    const rows =
      output._tag === "Failure" || output.success.truncated
        ? null
        : Option.getOrNull(decodeRows(output.success.stdout));
    const what = state === "MERGED" ? "merged" : "raised";
    if (rows === null) {
      gaps.push(`${repository}: the ${what} pull requests could not be read.`);
      return [];
    }
    if (rows.length >= LIST_LIMIT) {
      gaps.push(`${repository}: only the first ${LIST_LIMIT} ${what} pull requests were read.`);
    }
    const decoded = rows.flatMap((raw) => Option.toArray(decodeRow(raw)));
    if (decoded.length < rows.length) {
      gaps.push(
        `${repository}: ${rows.length - decoded.length} ${what} pull requests could not be read.`,
      );
    }
    return decoded;
  });

  /**
   * When each pull request merged, from its own activity. A listing row has no merge time, and its
   * last update moves with every later comment.
   */
  const mergeTimes = Effect.fnUntraced(function* (
    repository: string,
    numbers: ReadonlyArray<number>,
  ) {
    const [workspace = "", repo = ""] = repository.split("/");
    const batches = Array.from({ length: Math.ceil(numbers.length / ACTIVITY_BATCH) }, (_, index) =>
      numbers.slice(index * ACTIVITY_BATCH, (index + 1) * ACTIVITY_BATCH),
    );
    const answers = yield* Effect.forEach(
      batches,
      (batch) =>
        twg
          .run({
            args: [
              "bitbucket",
              "pull-requests",
              "activity",
              ...batch.map(String),
              "--workspace",
              workspace,
              "--repo",
              repo,
              "--type",
              "update",
              "--limit",
              String(ACTIVITY_EVENTS),
              "-o",
              "json",
            ],
            maxOutputBytes: LIST_BYTES,
          })
          .pipe(
            Effect.map((output) => {
              const answer = output.truncated
                ? null
                : Option.getOrNull(decodeActivity(output.stdout));
              if (answer === null) return [];
              if ("items" in answer) return answer.items;
              // A bare list of events belongs to the one pull request that was asked about.
              const only = batch.length === 1 ? batch[0] : null;
              return [{ input: only, ok: true, data: answer }];
            }),
            Effect.orElseSucceed(() => []),
          ),
      { concurrency: 2 },
    );
    const times = new Map<number, number>();
    for (const item of answers.flat()) {
      const merge = (item.data ?? []).find(
        (event) => event.update?.state?.toUpperCase() === "MERGED",
      );
      const at = seconds(merge?.update?.date);
      const number = item.input == null ? Number.NaN : Number(item.input);
      if (item.ok !== false && at !== null && Number.isSafeInteger(number)) times.set(number, at);
    }
    return times;
  });

  // Merged in the window means updated since it opened, so that listing holds every candidate.
  const mergedIn = Effect.fnUntraced(function* (repository: string) {
    const rows = yield* list(repository, "MERGED", "--updated-since");
    const times = yield* mergeTimes(
      repository,
      rows.map((row) => row.id),
    );
    const unknown = rows.filter((row) => !times.has(row.id)).map((row) => `#${row.id}`);
    if (unknown.length > 0) {
      gaps.push(
        `${repository}: when ${unknown.join(", ")} merged could not be read, so they are not listed.`,
      );
    }
    return rows.flatMap((row) => {
      const at = times.get(row.id);
      return at !== undefined && within(at) ? [toPullRequest(repository, row, isoInstant(at))] : [];
    });
  });

  const raisedIn = Effect.fnUntraced(function* (repository: string) {
    const rows = yield* list(repository, "OPEN", "--created-since");
    const undated = rows
      .filter((row) => seconds(row.created_on) === null)
      .map((row) => `#${row.id}`);
    if (undated.length > 0) {
      gaps.push(
        `${repository}: when ${undated.join(", ")} was raised could not be read, so they are not listed.`,
      );
    }
    return rows.flatMap((row) => {
      const at = seconds(row.created_on);
      return at !== null && within(at)
        ? [toPullRequest(repository, row, row.created_on ?? "")]
        : [];
    });
  });

  const detail = Effect.fnUntraced(function* (repository: string, number: number) {
    const [workspace = "", repo = ""] = repository.split("/");
    const args = [
      "bitbucket",
      "pull-requests",
      "get",
      String(number),
      "--workspace",
      workspace,
      "--repo",
      repo,
      "-o",
      "json",
    ];
    const output = yield* twg.run({ args, maxOutputBytes: DETAIL_BYTES }).pipe(Effect.result);
    return output._tag === "Failure" || output.success.truncated
      ? null
      : Option.getOrNull(decodeDetail(output.success.stdout));
  });

  const queue = yield* twg
    .run({
      args: [
        "pull-requests",
        "query",
        "--scope",
        "me",
        "--role",
        "reviewer",
        "--state",
        "open",
        "--limit",
        String(QUEUE_LIMIT),
        "-o",
        "json",
      ],
      maxOutputBytes: LIST_BYTES,
    })
    .pipe(
      Effect.map((output) =>
        output.truncated ? null : parseReviewRequests(output.stdout, QUEUE_LIMIT),
      ),
      Effect.orElseSucceed(() => null),
    );
  // A queue cut at the limit cannot say that a pull request is absent from it.
  const youReview = (pr: CollectedPullRequest) => {
    if (queue === null) return null;
    const listed = queue.items.some(
      (item) =>
        item.number === pr.number &&
        `${item.workspace}/${item.repo}`.toLowerCase() ===
          `${pr.workspace}/${pr.repo}`.toLowerCase(),
    );
    return listed || !queue.truncated ? listed : null;
  };

  const keep = (found: ReadonlyArray<CollectedPullRequest>) =>
    found.filter((pr) => {
      if (!isExcluded(pr)) return true;
      excluded.push({ repo: `${pr.workspace}/${pr.repo}`, number: pr.number });
      return false;
    });
  const withDetail = (found: ReadonlyArray<CollectedPullRequest>) =>
    Effect.forEach(
      found,
      Effect.fnUntraced(function* (pr) {
        const row = yield* detail(`${pr.workspace}/${pr.repo}`, pr.number);
        const approvers =
          row === null ? null : toPullRequest(`${pr.workspace}/${pr.repo}`, row, pr.at).approvers;
        return { ...pr, approvers, youReview: youReview(pr) };
      }),
      { concurrency: 3 },
    );

  const perRepo = yield* Effect.forEach(
    input.repos,
    (repository) => Effect.all({ merged: mergedIn(repository), raised: raisedIn(repository) }),
    { concurrency: 2 },
  );
  const merged = yield* withDetail(keep(perRepo.flatMap((repo) => repo.merged)));
  const raised = yield* withDetail(keep(perRepo.flatMap((repo) => repo.raised)));

  const known = new Set(
    [...merged, ...raised].map((pr) => `${pr.workspace}/${pr.repo}#${pr.number}`.toLowerCase()),
  );
  const configured = new Map(
    input.repos.map((repository) => [repository.toLowerCase(), repository]),
  );
  const named = new Map<string, { repository: string; number: number }>();
  for (const match of input.slackText.matchAll(PULL_REQUEST_LINK)) {
    const repository = configured.get(`${match[1]}/${match[2]}`.toLowerCase());
    const key = `${match[1]}/${match[2]}#${match[3]}`.toLowerCase();
    if (repository !== undefined && !known.has(key)) {
      named.set(key, { repository, number: Number(match[3]) });
    }
  }
  if (named.size > REFERENCED_LIMIT) {
    gaps.push(`${named.size - REFERENCED_LIMIT} pull requests named in Slack were not looked up.`);
  }
  const unresolved: Array<{ repo: string; number: number }> = [];
  const referenced = yield* Effect.forEach(
    [...named.values()].slice(0, REFERENCED_LIMIT),
    Effect.fnUntraced(function* ({ repository, number }) {
      const row = yield* detail(repository, number);
      if (row === null) {
        unresolved.push({ repo: repository, number });
        return [];
      }
      const pr = toPullRequest(repository, row, row.updated_on ?? "");
      return [{ ...pr, youReview: youReview(pr) }];
    }),
    { concurrency: 3 },
  );

  return {
    merged: merged.toSorted((a, b) => a.at.localeCompare(b.at)),
    raised: raised.toSorted((a, b) => a.at.localeCompare(b.at)),
    referenced: keep(referenced.flat()),
    unresolved,
    excluded,
    gaps,
  } satisfies CollectedPullRequests;
});
