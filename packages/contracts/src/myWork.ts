import * as Schema from "effect/Schema";

import { PositiveInt, ThreadId } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

/** How many rows each list asks its source for; a full list is shown as "the first N". */
export const MY_WORK_ISSUE_LIMIT = 25;
export const MY_WORK_REVIEW_LIMIT = 20;
export const MY_WORK_DESCRIPTION_MAX_LENGTH = 600;

// Both reach a command line as their own argument, so neither may read as a flag.
const BitbucketSlug = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/));

const REVIEW_THREAD_PREFIX = "thread:my-work-review:";
const REVIEW_SLUG = /^[a-z0-9_][a-z0-9._-]{0,99}$/;
const REVIEW_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** A pull request by where it lives. The server builds every command and file name from these. */
export const MyWorkPullRequestRef = Schema.Struct({
  workspace: BitbucketSlug,
  repo: BitbucketSlug,
  number: PositiveInt,
});
export type MyWorkPullRequestRef = typeof MyWorkPullRequestRef.Type;

/** A pull request that waits on the host account's review. All text is the author's: show it as plain text. */
export const MyWorkPullRequest = Schema.Struct({
  ...MyWorkPullRequestRef.fields,
  title: Schema.String,
  url: Schema.String,
  author: Schema.NullOr(Schema.String),
  draft: Schema.Boolean,
  sourceBranch: Schema.NullOr(Schema.String),
  destinationBranch: Schema.NullOr(Schema.String),
  commentCount: Schema.NullOr(Schema.Int),
  /** Cut to `MY_WORK_DESCRIPTION_MAX_LENGTH` on the server. */
  description: Schema.String,
  updatedAt: Schema.NullOr(Schema.String),
});
export type MyWorkPullRequest = typeof MyWorkPullRequest.Type;

/** A Jira work item assigned to the host account. */
export const MyWorkIssue = Schema.Struct({
  key: Schema.String,
  summary: Schema.String,
  url: Schema.String,
  status: Schema.NullOr(Schema.String),
  /** Jira's status category key: `new`, `indeterminate` or `done`. Anything else sorts last. */
  statusCategory: Schema.NullOr(Schema.String),
  issueType: Schema.NullOr(Schema.String),
  priority: Schema.NullOr(Schema.String),
  project: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.String),
});
export type MyWorkIssue = typeof MyWorkIssue.Type;

export const MyWorkSectionError = Schema.Struct({
  kind: Schema.Literals(["cli-missing", "signed-out", "failed"]),
  message: Schema.String,
});
export type MyWorkSectionError = typeof MyWorkSectionError.Type;

/**
 * One list. After a failed refresh `items` and `fetchedAt` keep the last good answer and `error`
 * says what went wrong; before any good answer `fetchedAt` is null.
 */
const myWorkSection = <S extends Schema.Top>(item: S) =>
  Schema.Struct({
    items: Schema.Array(item),
    fetchedAt: Schema.NullOr(Schema.String),
    truncated: Schema.Boolean,
    error: Schema.NullOr(MyWorkSectionError),
  });

export const MyWorkReviewSection = myWorkSection(MyWorkPullRequest);
export type MyWorkReviewSection = typeof MyWorkReviewSection.Type;
export const MyWorkIssueSection = myWorkSection(MyWorkIssue);
export type MyWorkIssueSection = typeof MyWorkIssueSection.Type;

/** `disabled` until the host owner turns My work on; nothing is fetched before that. */
export const MyWorkResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("disabled") }),
  Schema.Struct({
    status: Schema.Literal("ready"),
    reviews: MyWorkReviewSection,
    issues: MyWorkIssueSection,
  }),
]);
export type MyWorkResult = typeof MyWorkResult.Type;

export const MyWorkGetInput = Schema.Struct({
  /** Ask the sources again instead of answering from the one-minute cache. */
  refresh: Schema.optionalKey(Schema.Boolean),
});
export type MyWorkGetInput = typeof MyWorkGetInput.Type;

export const MyWorkStartReviewInput = Schema.Struct({
  /** Names this click. A retry with the same id finishes or returns the same review thread. */
  requestId: Schema.String.check(Schema.isPattern(REVIEW_REQUEST_ID)),
  pullRequest: MyWorkPullRequestRef,
  /** The model a new thread would use. Only Claude and Codex can run a read-only review. */
  modelSelection: ModelSelection,
});
export type MyWorkStartReviewInput = typeof MyWorkStartReviewInput.Type;

/**
 * The id of the thread that reviews a pull request. It names the pull request, so a client can
 * find the reviews of one among the threads it already lists, and the request that started it.
 */
export function myWorkReviewThreadId(
  { workspace, repo, number }: MyWorkPullRequestRef,
  requestId: string,
): ThreadId {
  return ThreadId.make(
    `${REVIEW_THREAD_PREFIX}${workspace.toLowerCase()}:${repo.toLowerCase()}:${number}:${requestId}`,
  );
}

/** What `myWorkReviewThreadId` put into a thread id, or null for any other thread. */
export function myWorkReviewThreadTarget(
  threadId: string,
): { readonly pullRequest: MyWorkPullRequestRef; readonly requestId: string } | null {
  if (!threadId.startsWith(REVIEW_THREAD_PREFIX)) return null;
  const [workspace, repo, number, requestId, ...rest] = threadId
    .slice(REVIEW_THREAD_PREFIX.length)
    .split(":");
  if (
    workspace === undefined ||
    repo === undefined ||
    number === undefined ||
    requestId === undefined ||
    rest.length > 0 ||
    !REVIEW_SLUG.test(workspace) ||
    !REVIEW_SLUG.test(repo) ||
    !/^[1-9][0-9]{0,9}$/.test(number) ||
    !REVIEW_REQUEST_ID.test(requestId)
  ) {
    return null;
  }
  return { pullRequest: { workspace, repo, number: Number(number) }, requestId };
}

export const MyWorkStartReviewResult = Schema.Struct({ threadId: ThreadId });
export type MyWorkStartReviewResult = typeof MyWorkStartReviewResult.Type;

export class MyWorkStartReviewError extends Schema.TaggedError<MyWorkStartReviewError>()(
  "MyWorkStartReviewError",
  {
    reason: Schema.Literals([
      "disabled",
      "provider-unsupported",
      "not-in-queue",
      "queue-unavailable",
      "fetch-failed",
      "launch-failed",
    ]),
    message: Schema.String,
  },
) {}

export const MyWorkReviewDecision = Schema.Literals(["approve", "request-changes", "decline"]);
export type MyWorkReviewDecision = typeof MyWorkReviewDecision.Type;

/**
 * Where a review thread's review stands. The decision is the agent's recommendation to the
 * reviewer; nothing is posted to the pull request.
 */
export const MyWorkReview = Schema.Struct({
  state: Schema.Literals(["running", "finished", "failed"]),
  /** Null until the review finishes, and when its report names no decision. */
  decision: Schema.NullOr(MyWorkReviewDecision),
  /** The agent's report as Markdown, without its decision line. Empty until the review finishes. */
  report: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
});
export type MyWorkReview = typeof MyWorkReview.Type;

export const MyWorkGetReviewInput = Schema.Struct({ threadId: ThreadId });
export type MyWorkGetReviewInput = typeof MyWorkGetReviewInput.Type;
