import type { MyWorkIssue, MyWorkPullRequest, MyWorkSectionError } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  createReviewRequestIds,
  isReviewThreadRunning,
  latestReviewThread,
  type MyWorkReviewThread,
  resolveMyWorkReviewView,
  reviewThreadPullRequestKey,
  reviewThreadRevision,
  canRunMyWorkReview,
  filterMyWorkReviews,
  groupMyWorkIssues,
  issueSelectionKey,
  latestFetchedAt,
  myWorkLocation,
  type MyWorkReady,
  pullRequestSelectionKey,
  resolveMyWorkSelection,
  resolveMyWorkViewState,
} from "./myWork.logic";

const pullRequest = (number: number): MyWorkPullRequest => ({
  workspace: "acme",
  repo: "widgets",
  number,
  title: `Pull request ${number}`,
  url: `https://bitbucket.org/acme/widgets/pull-requests/${number}`,
  author: "Kim Lee",
  draft: false,
  sourceBranch: "feature",
  destinationBranch: "main",
  commentCount: 0,
  description: "",
  updatedAt: null,
});

const issue = (key: string, statusCategory: string | null): MyWorkIssue => ({
  key,
  summary: `Summary of ${key}`,
  url: `https://example.atlassian.net/browse/${key}`,
  status: null,
  statusCategory,
  issueType: null,
  priority: null,
  project: null,
  updatedAt: null,
});

const ready = (input: {
  readonly pullRequests?: ReadonlyArray<MyWorkPullRequest>;
  readonly issues?: ReadonlyArray<MyWorkIssue>;
  readonly reviewsError?: MyWorkSectionError | null;
  readonly issuesError?: MyWorkSectionError | null;
  readonly reviewsFetchedAt?: string | null;
  readonly issuesFetchedAt?: string | null;
}): MyWorkReady => ({
  status: "ready",
  reviews: {
    items: input.pullRequests ?? [],
    fetchedAt: input.reviewsFetchedAt ?? null,
    truncated: false,
    error: input.reviewsError ?? null,
  },
  issues: {
    items: input.issues ?? [],
    fetchedAt: input.issuesFetchedAt ?? null,
    truncated: false,
    error: input.issuesError ?? null,
  },
});

const sourceError = (kind: MyWorkSectionError["kind"]): MyWorkSectionError => ({
  kind,
  message: kind,
});

describe("groupMyWorkIssues", () => {
  it("lists started work, then waiting work, then the rest, and leaves empty groups out", () => {
    const groups = groupMyWorkIssues([
      issue("A-1", "new"),
      issue("A-2", "done"),
      issue("A-3", "indeterminate"),
      issue("A-4", null),
      issue("A-5", "indeterminate"),
    ]);
    expect(groups.map((group) => [group.id, group.issues.map((entry) => entry.key)])).toEqual([
      ["inProgress", ["A-3", "A-5"]],
      ["toDo", ["A-1"]],
      ["other", ["A-2", "A-4"]],
    ]);
    expect(groupMyWorkIssues([issue("A-1", "new")]).map((group) => group.id)).toEqual(["toDo"]);
  });
});

describe("filterMyWorkReviews", () => {
  const bot = { ...pullRequest(1), author: "Renovate Bot", sourceBranch: "deps/react" };
  const human = {
    ...pullRequest(2),
    title: "fix: update Renovate config",
    author: null,
    sourceBranch: null,
    repo: "build-tools",
  };
  const result = ready({ pullRequests: [bot, human], issues: [issue("A-1", "new")] });

  it("matches literal phrases anywhere or only in the named field", () => {
    const rows = (...rules: string[]) => filterMyWorkReviews(result, rules).reviews.items;
    expect(rows("  rEnOvAtE  ")).toEqual([]);
    expect(rows(" AUTHOR: renovate ")).toEqual([human]);
    expect(rows("title:fix: update")).toEqual([bot]);
    expect(rows("repo:ACME/build")).toEqual([bot]);
    expect(rows("PR: Acme/build-tools#2")).toEqual([bot]);
    expect(rows("pr:acme/build-tools#20", "pr:other/build-tools#2")).toEqual([bot, human]);
    expect(rows("branch:deps/")).toEqual([human]);
    expect(rows("branch:main", "title:bot", "author:", "  ", ".*")).toEqual([bot, human]);
  });

  it("falls back to visible work and restores the cached queue when rules are cleared", () => {
    const selected = pullRequestSelectionKey(bot);
    const one = filterMyWorkReviews(result, ["author:bot"]);
    expect(resolveMyWorkSelection(one, selected)?.key).toBe(pullRequestSelectionKey(human));
    const none = filterMyWorkReviews(result, ["author:bot", "repo:tools"]);
    expect(resolveMyWorkSelection(none, selected)?.key).toBe("issue:A-1");
    expect(none.issues).toBe(result.issues);
    expect(filterMyWorkReviews(result, []).reviews.items).toEqual([bot, human]);
  });
});

describe("resolveMyWorkSelection", () => {
  it("routes inbox links to factory history and restricts selection to the visible list", () => {
    expect(myWorkLocation("", true).section).toBe("pull-requests");
    expect(myWorkLocation("#tickets", true).section).toBe("tickets");
    expect(myWorkLocation("review-run-id", true)).toEqual({ section: "factory", focus: "run-id" });
    expect(myWorkLocation("#factory", true)).toEqual({ section: "factory", focus: "" });
    expect(myWorkLocation("#review-run-id", false).section).toBe("pull-requests");
    expect(resolveMyWorkSelection(result, "issue:A-1", "pull-requests")?.kind).toBe("pullRequest");
    expect(resolveMyWorkSelection(result, null, "tickets")?.key).toBe("issue:A-2");
    expect(
      resolveMyWorkSelection(ready({ issues: result.issues.items }), null, "pull-requests"),
    ).toBeNull();
    expect(
      resolveMyWorkSelection(ready({ pullRequests: result.reviews.items }), null, "tickets"),
    ).toBeNull();
  });
  const result = ready({
    pullRequests: [pullRequest(1), pullRequest(2)],
    issues: [issue("A-1", "new"), issue("A-2", "indeterminate")],
  });

  it("starts on the first pull request, else on the first work item as listed", () => {
    expect(resolveMyWorkSelection(result, null)?.key).toBe(pullRequestSelectionKey(pullRequest(1)));
    expect(resolveMyWorkSelection(ready({ issues: result.issues.items }), null)?.key).toBe(
      issueSelectionKey({ key: "A-2" }),
    );
    expect(resolveMyWorkSelection(ready({}), null)).toBeNull();
  });

  it("keeps the selected row and falls back once it is gone", () => {
    const selected = issueSelectionKey({ key: "A-1" });
    expect(resolveMyWorkSelection(result, selected)).toMatchObject({
      kind: "issue",
      issue: { key: "A-1" },
    });
    expect(
      resolveMyWorkSelection(ready({ pullRequests: [pullRequest(2)] }), selected),
    ).toMatchObject({ kind: "pullRequest", pullRequest: { number: 2 } });
  });
});

describe("resolveMyWorkViewState", () => {
  const view = (input: Partial<Parameters<typeof resolveMyWorkViewState>[0]>) =>
    resolveMyWorkViewState({ supported: true, enabled: true, result: null, error: null, ...input })
      .kind;

  it("asks for an update or for consent before it reads anything", () => {
    expect(view({ supported: null })).toBe("loading");
    expect(view({ supported: false, result: ready({}) })).toBe("unsupported");
    expect(view({ enabled: false, result: ready({}) })).toBe("turnOn");
    expect(view({ result: { status: "disabled" } })).toBe("turnOn");
  });

  it("shows the lists once they answer and the failure when they do not", () => {
    expect(view({})).toBe("loading");
    expect(view({ error: "The environment request failed." })).toBe("failed");
    expect(view({ result: ready({}) })).toBe("ready");
  });

  it("replaces the lists only when one cause leaves both with nothing to show", () => {
    const missing = sourceError("cli-missing");
    const signedOut = sourceError("signed-out");
    expect(
      resolveMyWorkViewState({
        supported: true,
        enabled: true,
        result: ready({ reviewsError: signedOut, issuesError: signedOut }),
        error: null,
      }),
    ).toEqual({ kind: "sourceUnavailable", error: signedOut });
    expect(view({ result: ready({ reviewsError: missing, issuesError: missing }) })).toBe(
      "sourceUnavailable",
    );
    expect(view({ result: ready({ reviewsError: missing }) })).toBe("ready");
    expect(view({ result: ready({ reviewsError: missing, issuesError: signedOut }) })).toBe(
      "ready",
    );
    expect(
      view({
        result: ready({
          reviewsError: sourceError("failed"),
          issuesError: sourceError("failed"),
        }),
      }),
    ).toBe("ready");
    expect(
      view({
        result: ready({
          pullRequests: [pullRequest(1)],
          reviewsError: missing,
          issuesError: missing,
        }),
      }),
    ).toBe("ready");
  });
});

describe("canRunMyWorkReview", () => {
  it("allows only the providers that can hold a review to reading", () => {
    expect(["claudeAgent", "codex", "cursor", "opencode", null].map(canRunMyWorkReview)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});

describe("a pull request's review thread", () => {
  const thread = (
    id: string,
    createdAt: string,
    status: string | null = "completed",
    archivedAt: string | null = null,
  ): MyWorkReviewThread => ({
    id,
    createdAt,
    archivedAt,
    latestRun: status === null ? null : { runId: `run-of-${id}`, status },
  });
  const first = thread("thread:my-work-review:acme:widgets:7:request-0001", "2026-12-11T10:00:00Z");
  const second = thread(
    "thread:my-work-review:acme:widgets:7:request-0002",
    "2026-12-11T11:00:00Z",
  );

  it("is the newest thread whose id names the pull request, in any letter case", () => {
    const threads = [
      second,
      first,
      thread("thread:my-work-review:acme:widgets:8:request-0003", "2026-12-11T12:00:00Z"),
      thread("thread:my-work-review:other:widgets:7:request-0004", "2026-12-11T12:00:00Z"),
      thread("thread-ordinary", "2026-12-11T12:00:00Z"),
      // An id from before the pull request was part of it.
      thread("thread:my-work-review:request-0005", "2026-12-11T12:00:00Z"),
    ];
    expect(latestReviewThread(threads, { workspace: "Acme", repo: "Widgets", number: 7 })).toBe(
      second,
    );
    expect(
      latestReviewThread(threads, { workspace: "acme", repo: "widgets", number: 9 }),
    ).toBeNull();
    expect(reviewThreadPullRequestKey(second)).toBe("acme/widgets#7");
    expect(reviewThreadPullRequestKey({ id: "thread-ordinary" })).toBeNull();
  });

  it("falls back to the earlier review once the newest is archived", () => {
    const archived = { ...second, archivedAt: "2026-12-11T11:30:00Z" };
    expect(
      latestReviewThread([first, archived], { workspace: "acme", repo: "widgets", number: 7 }),
    ).toBe(first);
  });

  it("is at work through every state before its run ends, and its revision follows the run", () => {
    for (const status of ["preparing", "queued", "starting", "running", "waiting"]) {
      expect(isReviewThreadRunning(thread("t", "2026-12-11T10:00:00Z", status))).toBe(true);
    }
    for (const status of ["completed", "failed", "interrupted", null]) {
      expect(isReviewThreadRunning(thread("t", "2026-12-11T10:00:00Z", status))).toBe(false);
    }
    expect(isReviewThreadRunning(null)).toBe(false);
    const running = thread("t", "2026-12-11T10:00:00Z", "running");
    const done = thread("t", "2026-12-11T10:00:00Z", "completed");
    expect(reviewThreadRevision(running)).not.toBe(reviewThreadRevision(done));
    expect(reviewThreadRevision(null)).toBe("none");
  });
});

describe("resolveMyWorkReviewView", () => {
  const running = { latestRun: { runId: "run-1", status: "running" } };
  const ended = { latestRun: { runId: "run-1", status: "completed" } };
  const finished = {
    state: "finished",
    decision: "request-changes",
    report: "The retry never stops.",
    finishedAt: "2026-12-11T10:05:00Z",
  } as const;

  it("reads as running from the click until the server says otherwise", () => {
    expect(resolveMyWorkReviewView({ starting: true, thread: null, review: null })).toEqual({
      kind: "running",
    });
    expect(resolveMyWorkReviewView({ starting: false, thread: running, review: null })).toEqual({
      kind: "running",
    });
    // The thread list shows the run ended before the finished review has been read again.
    expect(
      resolveMyWorkReviewView({
        starting: false,
        thread: ended,
        review: { state: "running", decision: null, report: "", finishedAt: null },
      }),
    ).toEqual({ kind: "running" });
  });

  it("shows the decision and report of a finished review, whatever the thread does later", () => {
    expect(resolveMyWorkReviewView({ starting: false, thread: running, review: finished })).toEqual(
      {
        kind: "finished",
        decision: "request-changes",
        report: "The retry never stops.",
        finishedAt: "2026-12-11T10:05:00Z",
      },
    );
  });

  it("shows a stopped review as failed and an unknown one as none", () => {
    expect(
      resolveMyWorkReviewView({
        starting: false,
        thread: ended,
        review: { state: "failed", decision: null, report: "", finishedAt: null },
      }),
    ).toEqual({ kind: "failed" });
    expect(resolveMyWorkReviewView({ starting: false, thread: ended, review: null })).toEqual({
      kind: "none",
    });
    expect(resolveMyWorkReviewView({ starting: false, thread: null, review: null })).toEqual({
      kind: "none",
    });
  });
});

describe("createReviewRequestIds", () => {
  it("retries a failed start under the same id and starts the next review under a new one", () => {
    let made = 0;
    const ids = createReviewRequestIds(() => `request-${++made}`);
    // No start was reported for the first click, as after a launch failure or a lost reply.
    expect([ids.for("acme/widgets#12"), ids.for("acme/widgets#12")]).toEqual([
      "request-1",
      "request-1",
    ]);
    expect(ids.for("acme/widgets#13")).toBe("request-2");

    ids.started("acme/widgets#12");
    expect(ids.for("acme/widgets#12")).toBe("request-3");
    expect(ids.for("acme/widgets#13")).toBe("request-2");
  });
});

describe("latestFetchedAt", () => {
  it("reports the newer reading and ignores a list that never loaded", () => {
    const older = "2026-12-11T09:00:00.000Z";
    const newer = "2026-12-11T09:05:00.000Z";
    expect(latestFetchedAt(ready({ reviewsFetchedAt: older, issuesFetchedAt: newer }))).toBe(newer);
    expect(latestFetchedAt(ready({ reviewsFetchedAt: newer, issuesFetchedAt: older }))).toBe(newer);
    expect(latestFetchedAt(ready({ issuesFetchedAt: older }))).toBe(older);
    expect(latestFetchedAt(ready({}))).toBeNull();
  });
});
