import { compileMyWorkExclusions } from "@t3tools/shared/myWorkExclusions";
import { myWorkPullRequestKey } from "@t3tools/client-runtime/state/my-work";
import {
  type MyWorkIssue,
  type MyWorkPullRequest,
  type MyWorkPullRequestRef,
  type MyWorkResult,
  type MyWorkReview,
  type MyWorkReviewDecision,
  type MyWorkSectionError,
  myWorkReviewThreadTarget,
} from "@t3tools/contracts";
import { msg } from "gt-react";

export type MyWorkReady = Extract<MyWorkResult, { readonly status: "ready" }>;

/** Filter the current view so clearing a rule restores rows even during the cache lifetime. */
export function filterMyWorkReviews(result: MyWorkReady, lines: readonly string[]): MyWorkReady {
  const { count, match } = compileMyWorkExclusions(lines);
  if (!count) return result;
  const items = result.reviews.items.filter(
    (pr) =>
      !match({
        ...pr,
        repo: pr.workspace + "/" + pr.repo,
      }),
  );
  return { ...result, reviews: { ...result.reviews, items } };
}

export const pullRequestSelectionKey = (pullRequest: MyWorkPullRequestRef) =>
  `pr:${myWorkPullRequestKey(pullRequest)}`;

export const issueSelectionKey = (issue: Pick<MyWorkIssue, "key">) => `issue:${issue.key}`;

export type MyWorkIssueGroupId = "inProgress" | "toDo" | "other";

export interface MyWorkIssueGroup {
  readonly id: MyWorkIssueGroupId;
  readonly issues: ReadonlyArray<MyWorkIssue>;
}

const ISSUE_GROUP_ORDER: ReadonlyArray<MyWorkIssueGroupId> = ["inProgress", "toDo", "other"];

function issueGroupId(issue: MyWorkIssue): MyWorkIssueGroupId {
  if (issue.statusCategory === "indeterminate") return "inProgress";
  return issue.statusCategory === "new" ? "toDo" : "other";
}

/** Started work first, then what is waiting; empty groups are left out. */
export function groupMyWorkIssues(
  issues: ReadonlyArray<MyWorkIssue>,
): ReadonlyArray<MyWorkIssueGroup> {
  return ISSUE_GROUP_ORDER.map((id) => ({
    id,
    issues: issues.filter((issue) => issueGroupId(issue) === id),
  })).filter((group) => group.issues.length > 0);
}

export type MyWorkSelection =
  | { readonly kind: "pullRequest"; readonly key: string; readonly pullRequest: MyWorkPullRequest }
  | { readonly kind: "issue"; readonly key: string; readonly issue: MyWorkIssue };

export type MyWorkSection = "pull-requests" | "tickets" | "factory";
export function myWorkLocation(hash: string, factory: boolean) {
  const value = hash.replace(/^#/, "");
  const focus = factory ? (/^review-([a-zA-Z0-9-]{1,80})$/.exec(value)?.[1] ?? "") : "";
  const section: MyWorkSection =
    factory && (focus || value === "factory")
      ? "factory"
      : value === "tickets"
        ? "tickets"
        : "pull-requests";
  return { section, focus };
}

/** The selected row while it is still listed, else the first row in reading order. */
export function resolveMyWorkSelection(
  result: MyWorkReady,
  selectedKey: string | null,
  section?: Exclude<MyWorkSection, "factory">,
): MyWorkSelection | null {
  const rows: ReadonlyArray<MyWorkSelection> = [
    ...(section === "tickets" ? [] : result.reviews.items).map((pullRequest) => ({
      kind: "pullRequest" as const,
      key: pullRequestSelectionKey(pullRequest),
      pullRequest,
    })),
    ...groupMyWorkIssues(section === "pull-requests" ? [] : result.issues.items).flatMap((group) =>
      group.issues.map((issue) => ({
        kind: "issue" as const,
        key: issueSelectionKey(issue),
        issue,
      })),
    ),
  ];
  return rows.find((row) => row.key === selectedKey) ?? rows[0] ?? null;
}

export type MyWorkViewState =
  | { readonly kind: "loading" }
  | { readonly kind: "unsupported" }
  | { readonly kind: "turnOn" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "sourceUnavailable"; readonly error: MyWorkSectionError }
  | { readonly kind: "ready"; readonly result: MyWorkReady };

// With nothing to show from either source, one shared cause replaces both lists.
function sharedSourceError(result: MyWorkReady): MyWorkSectionError | null {
  const { reviews, issues } = result;
  if (reviews.items.length > 0 || issues.items.length > 0) return null;
  if (reviews.error === null || reviews.error.kind === "failed") return null;
  return issues.error?.kind === reviews.error.kind ? reviews.error : null;
}

export function resolveMyWorkViewState(input: {
  /** Null until the environment's config has arrived. */
  readonly supported: boolean | null;
  readonly enabled: boolean;
  readonly result: MyWorkResult | null;
  readonly error: string | null;
}): MyWorkViewState {
  if (input.supported === null) return { kind: "loading" };
  if (!input.supported) return { kind: "unsupported" };
  if (!input.enabled || input.result?.status === "disabled") return { kind: "turnOn" };
  if (input.result === null) {
    return input.error === null ? { kind: "loading" } : { kind: "failed", message: input.error };
  }
  const error = sharedSourceError(input.result);
  return error === null
    ? { kind: "ready", result: input.result }
    : { kind: "sourceUnavailable", error };
}

/** When the lists were last read from their sources: the newer of the two readings. */
export function latestFetchedAt(result: MyWorkReady): string | null {
  const { fetchedAt: reviewsAt } = result.reviews;
  const { fetchedAt: issuesAt } = result.issues;
  if (reviewsAt === null || issuesAt === null) return reviewsAt ?? issuesAt;
  return Date.parse(issuesAt) > Date.parse(reviewsAt) ? issuesAt : reviewsAt;
}

export function authorInitials(author: string | null): string {
  const words = author?.match(/[\p{L}\p{N}]+/gu) ?? [];
  const initials = words
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
  return initials || "?";
}

/**
 * The request id of each pull request's review. An id is kept until its review has started, so a
 * retry after a failure or a lost reply finishes the thread the first click made.
 */
export function createReviewRequestIds(newId: () => string) {
  const ids = new Map<string, string>();
  return {
    for(pullRequestKey: string): string {
      const id = ids.get(pullRequestKey) ?? newId();
      ids.set(pullRequestKey, id);
      return id;
    },
    started(pullRequestKey: string): void {
      ids.delete(pullRequestKey);
    },
  };
}

const RUNNING_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

/** What the page reads of a thread to follow a review in it. */
export interface MyWorkReviewThread {
  readonly id: string;
  readonly createdAt: string;
  readonly archivedAt: string | null;
  readonly latestRun: { readonly runId: string; readonly status: string } | null;
}

/** The pull request a review thread reviews, as the key its row goes by; null for other threads. */
export function reviewThreadPullRequestKey(thread: Pick<MyWorkReviewThread, "id">): string | null {
  const target = myWorkReviewThreadTarget(thread.id);
  return target === null ? null : myWorkPullRequestKey(target.pullRequest).toLowerCase();
}

/** The newest review thread of a pull request. Archiving a review thread dismisses its result. */
export function latestReviewThread<Thread extends MyWorkReviewThread>(
  threads: ReadonlyArray<Thread>,
  pullRequest: MyWorkPullRequestRef,
): Thread | null {
  const key = myWorkPullRequestKey(pullRequest).toLowerCase();
  return threads
    .filter((thread) => thread.archivedAt === null && reviewThreadPullRequestKey(thread) === key)
    .reduce<Thread | null>(
      (latest, thread) =>
        latest === null || Date.parse(thread.createdAt) > Date.parse(latest.createdAt)
          ? thread
          : latest,
      null,
    );
}

export const isReviewThreadRunning = (thread: Pick<MyWorkReviewThread, "latestRun"> | null) =>
  thread !== null && thread.latestRun !== null && RUNNING_STATUSES.has(thread.latestRun.status);

/** Changes whenever the thread's latest run does, so a review is read again when it ends. */
export const reviewThreadRevision = (thread: Pick<MyWorkReviewThread, "latestRun"> | null) =>
  thread === null || thread.latestRun === null
    ? "none"
    : `${thread.latestRun.runId}:${thread.latestRun.status}`;

export type MyWorkReviewView =
  | { readonly kind: "none" }
  | { readonly kind: "running" }
  | { readonly kind: "failed" }
  | {
      readonly kind: "finished";
      readonly decision: MyWorkReviewDecision | null;
      readonly report: string;
      readonly finishedAt: string | null;
    };

/**
 * What the detail pane shows of a pull request's review. The server's answer decides once it is
 * in; until then a start under way or a thread at work reads as running.
 */
export function resolveMyWorkReviewView(input: {
  /** The start was sent and has not answered. */
  readonly starting: boolean;
  readonly thread: Pick<MyWorkReviewThread, "latestRun"> | null;
  /** Null when not loaded, or when the server has no review for the thread. */
  readonly review: MyWorkReview | null;
}): MyWorkReviewView {
  if (input.starting) return { kind: "running" };
  if (input.review === null) {
    return isReviewThreadRunning(input.thread) ? { kind: "running" } : { kind: "none" };
  }
  if (input.review.state !== "finished") return { kind: input.review.state };
  const { decision, report, finishedAt } = input.review;
  return { kind: "finished", decision, report, finishedAt };
}

export const MY_WORK_REVIEW_MODEL_REASON = msg(
  "Reviews run on Claude or Codex. Pick one as your default model.",
);

/** A read-only review needs a provider that can hold an agent to reading. */
export function canRunMyWorkReview(driver: string | null): boolean {
  return driver === "claudeAgent" || driver === "codex";
}
