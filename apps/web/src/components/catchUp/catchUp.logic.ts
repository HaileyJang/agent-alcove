import {
  CATCH_UP_DEFAULT_TIME_ZONE,
  CATCH_UP_MAX_WINDOW_DAYS,
  type CatchUpCoverage,
  type CatchUpResult,
  type CatchUpRun,
  catchUpThreadWindow,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type { Root } from "hast";

import { hastPlainTextDeep } from "../chat/markdownHast.logic";
import { isReviewThreadRunning } from "../myWork/myWork.logic";

export const CATCH_UP_PRESETS = ["sinceLast", "lastNight", "weekend", "custom"] as const;
export type CatchUpPreset = (typeof CATCH_UP_PRESETS)[number];

/** Epoch milliseconds, on whole seconds: a run's thread id names its window in seconds. */
export interface CatchUpWindow {
  readonly from: number;
  readonly to: number;
}

const DAY_MS = 86_400_000;
const EVENING_HOUR = 17;
const FRIDAY = 5;
const HISTORY_LIMIT = 10;

const wholeSeconds = (instant: number) => Math.floor(instant / 1000) * 1000;

/** The zone of the settings, or the default when this runtime does not know it. */
export function resolveCatchUpTimeZone(timeZone: string): string {
  return Option.isSome(DateTime.zoneMakeNamed(timeZone)) ? timeZone : CATCH_UP_DEFAULT_TIME_ZONE;
}

const inZone = (instant: number, timeZone: string) =>
  DateTime.makeZonedUnsafe(instant, { timeZone });

// 5:00 PM on the zone's calendar day `daysBack` days before the day `now` falls on.
function eveningBefore(now: number, timeZone: string, daysBack: number): number {
  return DateTime.toEpochMillis(
    DateTime.mutate(inZone(now, timeZone), (wallClock) => {
      wallClock.setUTCDate(wallClock.getUTCDate() - daysBack);
      wallClock.setUTCHours(EVENING_HOUR, 0, 0, 0);
    }),
  );
}

function weekendStart(now: number, timeZone: string): number {
  const daysSinceFriday = (DateTime.toParts(inZone(now, timeZone)).weekDay - FRIDAY + 7) % 7;
  const friday = eveningBefore(now, timeZone, daysSinceFriday);
  // On a Friday before 5:00 PM the weekend that began last is the one a week back.
  return friday <= now ? friday : eveningBefore(now, timeZone, 7);
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

/** An instant as the value of a `datetime-local` input that shows the zone's wall clock. */
export function formatCatchUpInput(instant: number, timeZone: string): string {
  const { year, month, day, hour, minute } = DateTime.toParts(inZone(instant, timeZone));
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;
}

const INPUT_VALUE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;

/** The instant a `datetime-local` value names when read as the zone's wall clock. */
export function parseCatchUpInput(value: string, timeZone: string): number | null {
  const match = INPUT_VALUE.exec(value);
  if (match === null) return null;
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0] = match.slice(1).map(Number);
  const wallClock = Date.UTC(year, month - 1, day, hour, minute);
  return Option.getOrNull(
    Option.map(
      DateTime.makeZoned(wallClock, { timeZone, adjustForTimeZone: true }),
      DateTime.toEpochMillis,
    ),
  );
}

/**
 * The window a preset or the two inputs name. Presets end now: last night starts at 5:00 PM the
 * day before, the weekend at 5:00 PM on Friday, and "since last" where the last complete
 * catch-up ended (last night when there is none).
 */
export function resolveCatchUpWindow(input: {
  readonly preset: CatchUpPreset;
  readonly now: number;
  readonly timeZone: string;
  readonly coveredTo: string | null;
  /** The From and To inputs: wall-clock times in the zone. */
  readonly customFrom: string;
  readonly customTo: string;
}): CatchUpWindow | null {
  const { preset, now, timeZone } = input;
  if (preset === "custom") {
    const from = parseCatchUpInput(input.customFrom, timeZone);
    const to = parseCatchUpInput(input.customTo, timeZone);
    return from === null || to === null ? null : { from, to };
  }
  const covered = input.coveredTo === null ? Number.NaN : Date.parse(input.coveredTo);
  let from = eveningBefore(now, timeZone, 1);
  if (preset === "weekend") from = weekendStart(now, timeZone);
  if (preset === "sinceLast" && !Number.isNaN(covered)) from = covered;
  return { from: wholeSeconds(from), to: wholeSeconds(now) };
}

/** One press of Generate: what was picked, and the window that pick meant at that moment. */
export interface CatchUpAttempt {
  /** The preset, or the two inputs of a custom window. A different pick is a different attempt. */
  readonly selection: string;
  readonly window: CatchUpWindow;
}

/**
 * What was picked, apart from the moment of the press. Only "since last catch-up" depends on
 * where the last one ended, so only its pick changes when that moves.
 */
export function catchUpSelection(input: {
  readonly preset: CatchUpPreset;
  readonly coveredTo: string | null;
  readonly customFrom: string;
  readonly customTo: string;
}): string {
  if (input.preset === "custom") return `custom:${input.customFrom}:${input.customTo}`;
  return input.preset === "sinceLast" ? `sinceLast:${input.coveredTo ?? ""}` : input.preset;
}

/**
 * What a press sends. A preset ends "now", so a second press would name a later window and start
 * a second run. While the server has not answered for an earlier press of the same pick, that
 * press is sent again as it was, and the server answers with the run it already made.
 */
export function resolveCatchUpAttempt(input: {
  readonly unconfirmed: CatchUpAttempt | null;
  readonly selection: string;
  readonly clicked: CatchUpWindow;
}): CatchUpAttempt {
  return input.unconfirmed?.selection === input.selection
    ? input.unconfirmed
    : { selection: input.selection, window: input.clicked };
}

/**
 * Whether a failed start left nothing behind: the server answered and refused. A reply that never
 * came, or a launch that broke off part-way, may have made the run.
 */
export function isCatchUpStartRefused(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { _tag, reason } = error as { readonly _tag?: unknown; readonly reason?: unknown };
  return _tag === "CatchUpStartError" && reason !== "launch-failed";
}

export type CatchUpWindowProblem = "missing" | "empty" | "tooLong";

export function catchUpWindowProblem(
  timeWindow: CatchUpWindow | null,
): CatchUpWindowProblem | null {
  if (timeWindow === null) return "missing";
  if (timeWindow.to <= timeWindow.from) return "empty";
  return timeWindow.to - timeWindow.from > CATCH_UP_MAX_WINDOW_DAYS * DAY_MS ? "tooLong" : null;
}

export type CatchUpBlock =
  | { readonly kind: "permission" }
  | { readonly kind: "model" }
  | { readonly kind: "problems"; readonly problems: ReadonlyArray<string> }
  | { readonly kind: "window"; readonly problem: CatchUpWindowProblem };

/** Why Generate cannot start a run, the first cause that applies; null when it can. */
export function resolveCatchUpBlock(input: {
  readonly canStart: boolean;
  /** The model a new thread would use is one a catch-up can run on. */
  readonly canRunModel: boolean;
  readonly problems: ReadonlyArray<string>;
  readonly window: CatchUpWindow | null;
}): CatchUpBlock | null {
  if (!input.canStart) return { kind: "permission" };
  if (!input.canRunModel) return { kind: "model" };
  if (input.problems.length > 0) return { kind: "problems", problems: input.problems };
  const problem = catchUpWindowProblem(input.window);
  return problem === null ? null : { kind: "window", problem };
}

export type CatchUpReady = Extract<CatchUpResult, { readonly status: "ready" }>;

export type CatchUpViewState =
  | { readonly kind: "loading" }
  | { readonly kind: "unsupported" }
  | { readonly kind: "turnOn" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly result: CatchUpReady };

export function resolveCatchUpViewState(input: {
  /** Null until the environment's config has arrived. */
  readonly supported: boolean | null;
  readonly enabled: boolean;
  readonly result: CatchUpResult | null;
  readonly error: string | null;
}): CatchUpViewState {
  if (input.supported === null) return { kind: "loading" };
  if (!input.supported) return { kind: "unsupported" };
  if (!input.enabled || input.result?.status === "disabled") return { kind: "turnOn" };
  if (input.result === null) {
    return input.error === null ? { kind: "loading" } : { kind: "failed", message: input.error };
  }
  return { kind: "ready", result: input.result };
}

/** What the page reads of a thread to list a catch-up and follow its run. */
export interface CatchUpThread {
  readonly id: ThreadId;
  readonly createdAt: string;
  readonly archivedAt: string | null;
  readonly latestRun: { readonly runId: string; readonly status: string } | null;
}

export interface CatchUpHistoryEntry<Thread extends CatchUpThread = CatchUpThread> {
  readonly threadId: ThreadId;
  /** The window the run was asked for. */
  readonly window: CatchUpWindow;
  /** Null for a run started here whose thread is not listed yet. */
  readonly thread: Thread | null;
}

// A run without a thread yet was started a moment ago, so it is the newest.
const createdAt = (thread: Pick<CatchUpThread, "createdAt"> | null) =>
  thread === null ? Number.POSITIVE_INFINITY : Date.parse(thread.createdAt);

/**
 * The catch-ups made last, newest first, whatever window each covered: the one just made is the
 * one to show. Archiving a catch-up's thread takes it off the list; a run started here is listed
 * before its thread exists.
 */
export function listCatchUpHistory<Thread extends CatchUpThread>(
  threads: ReadonlyArray<Thread>,
  startedThreadId: ThreadId | null,
): ReadonlyArray<CatchUpHistoryEntry<Thread>> {
  const started =
    startedThreadId === null || threads.some((thread) => thread.id === startedThreadId)
      ? []
      : [{ id: startedThreadId, thread: null }];
  const listed = threads
    .filter((thread) => thread.archivedAt === null)
    .map((thread) => ({ id: thread.id, thread }));
  return [...started, ...listed]
    .flatMap(({ id, thread }): Array<CatchUpHistoryEntry<Thread>> => {
      const named = catchUpThreadWindow(id);
      return named === null
        ? []
        : [{ threadId: id, window: { from: named.from * 1000, to: named.to * 1000 }, thread }];
    })
    .toSorted((left, right) =>
      // Both without a thread cannot happen, so the difference is never Infinity - Infinity.
      (left.thread === null) !== (right.thread === null)
        ? Number(right.thread === null) - Number(left.thread === null)
        : createdAt(right.thread) - createdAt(left.thread) ||
          right.window.to - left.window.to ||
          right.window.from - left.window.from,
    )
    .slice(0, HISTORY_LIMIT);
}

/** The run on screen: the one started or picked last while it can be shown, else the newest. */
export function resolveShownCatchUp(input: {
  readonly history: ReadonlyArray<Pick<CatchUpHistoryEntry, "threadId">>;
  readonly chosenThreadId: ThreadId | null;
  readonly startedThreadId: ThreadId | null;
}): ThreadId | null {
  const { history, chosenThreadId } = input;
  const shown =
    chosenThreadId !== null &&
    (chosenThreadId === input.startedThreadId ||
      history.some((entry) => entry.threadId === chosenThreadId));
  return shown ? chosenThreadId : (history[0]?.threadId ?? null);
}

export type CatchUpBadge =
  | "collecting"
  | "summarizing"
  | "done"
  | "partial"
  | "failed"
  | "interrupted";

/** Done only when the server says everything was read; a run it cannot vouch for is partial. */
export function catchUpRunBadge(run: Pick<CatchUpRun, "state" | "coverage">): CatchUpBadge {
  if (run.state !== "finished") return run.state;
  return run.coverage?.complete === true ? "done" : "partial";
}

/**
 * What the thread list alone says of a run. It cannot tell a complete run from a partial one, so
 * a run that ended well has no badge until its result is read.
 */
export function catchUpThreadBadge(
  thread: Pick<CatchUpThread, "latestRun"> | null,
): CatchUpBadge | null {
  if (isReviewThreadRunning(thread)) return "summarizing";
  const status = thread?.latestRun?.status;
  if (status === "failed") return "failed";
  return status === "interrupted" || status === "cancelled" ? "interrupted" : null;
}

export type CatchUpGenerateState = "idle" | "collecting" | "summarizing";

/** What the Generate button shows: a start under way or the shown run at work keeps it busy. */
export function resolveCatchUpGenerateState(input: {
  /** The start was sent, or it answered and the run it made has not been read yet. */
  readonly starting: boolean;
  readonly run: Pick<CatchUpRun, "state"> | null;
}): CatchUpGenerateState {
  if (input.starting || input.run?.state === "collecting") return "collecting";
  return input.run?.state === "summarizing" ? "summarizing" : "idle";
}

export function catchUpCoverageTotals(coverage: CatchUpCoverage) {
  return {
    channels: coverage.channels.length,
    threads: coverage.channels.reduce((total, channel) => total + channel.threads, 0),
    ...coverage.pullRequests,
  };
}

export interface CatchUpOutlineEntry {
  /** The id the renderer gave the heading. */
  readonly id: string;
  readonly label: string;
}

/** The report's sections: the `##` headings at its top level, as rendered. */
export function catchUpReportOutline(tree: Root): ReadonlyArray<CatchUpOutlineEntry> {
  return tree.children.flatMap((node) => {
    if (node.type !== "element" || node.tagName !== "h2") return [];
    const { id } = node.properties;
    const label = hastPlainTextDeep(node).trim();
    return typeof id === "string" && label !== "" ? [{ id, label }] : [];
  });
}
