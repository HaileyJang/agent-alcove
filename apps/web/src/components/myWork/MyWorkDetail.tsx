import type { MyWorkIssue, MyWorkPullRequest, MyWorkReviewDecision } from "@t3tools/contracts";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { ExternalLinkIcon, PlayIcon } from "lucide-react";
import { type ReactNode, useId } from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import ChatMarkdown from "~/components/ChatMarkdown";
import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";

import type { MarkdownExtensions } from "~/markdown/wordsHast";

import type { MyWorkReviewView } from "./myWork.logic";
import { IssueStatusBadge } from "./MyWorkQueue";

const PANE_CLASS = "flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4";
const META_CLASS = "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground";

// The address comes from the server's reading of Jira and Bitbucket; only a web page is opened.
function ExternalLinkButton({ url, children }: { url: string; children: ReactNode }) {
  const openLink = useOpenLink(undefined);
  if (!url.startsWith("https://")) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      render={<a href={url} target="_blank" rel="noopener noreferrer" />}
      onClick={(event) => {
        event.preventDefault();
        void openLink(url, { event }).catch(console.error);
      }}
    >
      {children}
      <ExternalLinkIcon aria-hidden />
    </Button>
  );
}

function Updated({ timestamp }: { timestamp: string | null }) {
  const gt = useGT();
  const relative = useRelativeTimeState(timestamp);
  if (relative.status !== "relative") return null;
  return <span>{gt`Updated ${{ time: relative.label }}`}</span>;
}

const DECISION_LABELS = {
  approve: msg({ context: "an agent's verdict on a pull request it reviewed" })`Approve`,
  "request-changes": msg({
    context: "an agent's verdict on a pull request it reviewed",
  })`Request changes`,
  decline: msg({ context: "an agent's verdict on a pull request it reviewed" })`Decline`,
} satisfies Record<MyWorkReviewDecision, unknown>;

const DECISION_VARIANTS = {
  approve: "success",
  "request-changes": "warning",
  decline: "error",
} as const satisfies Record<MyWorkReviewDecision, string>;

// The report repeats what the agent read in the pull request, which anyone can write. Shown
// here unasked, it must not load a URL: links and images are text, raw HTML is dropped.
const REVIEW_REPORT_MARKDOWN: MarkdownExtensions = { inert: true };

type ShownReview = Exclude<MyWorkReviewView, { kind: "none" }>;

function ReviewDecisionBadge({ decision }: { decision: MyWorkReviewDecision | null }) {
  const m = useMessages();
  if (decision === null) {
    return (
      <Badge variant="secondary" size="sm">
        <T>No decision</T>
      </Badge>
    );
  }
  return (
    <Badge variant={DECISION_VARIANTS[decision]} size="sm">
      {m(DECISION_LABELS[decision])}
    </Badge>
  );
}

function ReviewBody({ review, failure }: { review: ShownReview; failure: string | null }) {
  if (review.kind === "running") {
    return (
      <p className="text-sm text-muted-foreground">
        <T>The agent is reading the pull request. Its decision and findings will appear here.</T>
      </p>
    );
  }
  if (review.kind === "failed") {
    return (
      <p className="text-sm wrap-anywhere text-warning-foreground">
        {failure ?? <T>The review stopped before it finished.</T>}{" "}
        <T>Open the thread to see what happened, or run the agent again.</T>
      </p>
    );
  }
  if (review.report === "") {
    return (
      <p className="text-sm text-muted-foreground">
        <T>The agent gave no report. Open the thread to see what it did.</T>
      </p>
    );
  }
  return (
    <div className="min-w-0 text-sm">
      <ChatMarkdown
        text={review.report}
        cwd={undefined}
        extensions={REVIEW_REPORT_MARKDOWN}
        headingLevelOffset={3}
      />
    </div>
  );
}

/** The agent's review of the pull request above it: at work, stopped, or its verdict and report. */
function MyWorkReviewResult({
  review,
  failure,
  onOpenThread,
}: {
  review: ShownReview;
  failure: string | null;
  onOpenThread: (() => void) | null;
}) {
  return (
    <section aria-live="polite" className="flex min-w-0 flex-col gap-2 border-t pt-3">
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">
          <T>Agent recommendation</T>
        </h3>
        {review.kind === "finished" ? <ReviewDecisionBadge decision={review.decision} /> : null}
        {review.kind === "finished" && review.finishedAt !== null ? (
          <span className="text-xs text-muted-foreground">
            <RelativeTime timestamp={review.finishedAt} />
          </span>
        ) : null}
        <span className="flex-1" />
        {onOpenThread === null ? null : (
          <Button variant="ghost" size="xs" onClick={onOpenThread}>
            <T>Open thread</T>
          </Button>
        )}
      </header>
      <ReviewBody review={review} failure={failure} />
    </section>
  );
}

export function PullRequestPane({
  pullRequest,
  action,
  children,
}: {
  pullRequest: MyWorkPullRequest;
  action?: ReactNode;
  children: ReactNode;
}) {
  const gt = useGT();
  const { commentCount, destinationBranch, sourceBranch } = pullRequest;
  return (
    <article className={PANE_CLASS} aria-label={gt`Pull request`}>
      <header className="flex flex-col gap-1.5">
        <h2 className="text-base font-medium wrap-anywhere">{pullRequest.title}</h2>
        <p className={META_CLASS}>
          <span className="wrap-anywhere">
            {pullRequest.workspace}/{pullRequest.repo} #{pullRequest.number}
          </span>
          {pullRequest.author ? <span>{pullRequest.author}</span> : null}
          <Badge variant={pullRequest.draft ? "warning" : "success"} size="sm">
            {pullRequest.draft ? (
              <T context="pull request state">Draft</T>
            ) : (
              <T context="pull request state">Open</T>
            )}
          </Badge>
        </p>
        <p className={META_CLASS}>
          {destinationBranch && sourceBranch ? (
            <span className="font-mono wrap-anywhere">
              {destinationBranch} ← {sourceBranch}
            </span>
          ) : null}
          {commentCount === null ? null : (
            <span>
              {gt`${plural(
                { count: commentCount },
                {
                  one: part`${{ count: commentCount }} comment`,
                  other: part`${{ count: commentCount }} comments`,
                },
              )}`}
            </span>
          )}
          <Updated timestamp={pullRequest.updatedAt} />
        </p>
      </header>
      {pullRequest.description ? (
        <p className="text-sm wrap-anywhere whitespace-pre-wrap">{pullRequest.description}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {action}
        <ExternalLinkButton url={pullRequest.url}>
          <T>Open in Bitbucket</T>
        </ExternalLinkButton>
      </div>
      {children}
    </article>
  );
}

export function MyWorkPullRequestDetail({
  pullRequest,
  blockedReason,
  review,
  reviewFailure,
  onRun,
  onOpenReviewThread,
}: {
  pullRequest: MyWorkPullRequest;
  /** Why a review cannot start from here, shown under the button. */
  blockedReason: string | null;
  review: MyWorkReviewView;
  reviewFailure: string | null;
  onRun: () => void;
  /** Opens the thread the shown review ran in. */
  onOpenReviewThread: (() => void) | null;
}) {
  const reasonId = useId();
  const running = review.kind === "running";
  return (
    <PullRequestPane
      pullRequest={pullRequest}
      action={
        <Button
          size="sm"
          aria-busy={running || undefined}
          aria-disabled={(!running && blockedReason !== null) || undefined}
          aria-describedby={running || blockedReason === null ? undefined : reasonId}
          onClick={() => {
            if (!running && blockedReason === null) onRun();
          }}
        >
          {running ? <Spinner /> : <PlayIcon aria-hidden />}
          {running ? <T>Agent running…</T> : <T>Run agent</T>}
        </Button>
      }
    >
      {running || blockedReason === null ? null : (
        <p id={reasonId} className="text-xs text-warning-foreground">
          {blockedReason}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        <T>
          The agent reviews in a new read-only thread and reports its decision here. It can read the
          pull request but cannot change files or post to Bitbucket.
        </T>
      </p>
      {review.kind === "none" ? null : (
        <MyWorkReviewResult
          review={review}
          failure={reviewFailure}
          onOpenThread={onOpenReviewThread}
        />
      )}
    </PullRequestPane>
  );
}

export function MyWorkIssueDetail({ issue }: { issue: MyWorkIssue }) {
  const gt = useGT();
  return (
    <article className={PANE_CLASS} aria-label={gt`Jira work item`}>
      <header className="flex flex-col gap-1.5">
        <h2 className="text-base font-medium wrap-anywhere">
          <span className="font-semibold">{issue.key}</span> {issue.summary}
        </h2>
        <p className={META_CLASS}>
          {issue.issueType ? <span>{issue.issueType}</span> : null}
          <IssueStatusBadge issue={issue} />
          {issue.priority ? <span>{issue.priority}</span> : null}
          {issue.project ? <span>{issue.project}</span> : null}
          <Updated timestamp={issue.updatedAt} />
        </p>
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <ExternalLinkButton url={issue.url}>
          <T>Open in Jira</T>
        </ExternalLinkButton>
      </div>
    </article>
  );
}
