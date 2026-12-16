import { myWorkPullRequestKey } from "@t3tools/client-runtime/state/my-work";
import type { MyWorkIssue, MyWorkPullRequest, MyWorkSectionError } from "@t3tools/contracts";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { BookmarkIcon, BugIcon, CircleCheckIcon, ZapIcon } from "lucide-react";
import type { ReactNode } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { InlineButton } from "~/components/ui/button";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { Spinner } from "~/components/ui/spinner";

import {
  authorInitials,
  groupMyWorkIssues,
  issueSelectionKey,
  type MyWorkIssueGroupId,
  type MyWorkReady,
  type MyWorkSection,
  pullRequestSelectionKey,
} from "./myWork.logic";

const ROW_CLASS =
  "flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left hover:bg-accent/60 focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-[current=true]:bg-accent";

const ISSUE_GROUP_LABELS = {
  inProgress: msg("In progress"),
  toDo: msg("To do"),
  other: msg({ context: "group of Jira work items that are neither started nor waiting" })`Other`,
} satisfies Record<MyWorkIssueGroupId, unknown>;

/** What stopped a list from loading, in the words the page uses for it everywhere. */
export function MyWorkSourceErrorText({
  error,
  environmentName,
}: {
  error: MyWorkSectionError;
  environmentName: string;
}) {
  if (error.kind === "cli-missing") {
    return (
      <T>
        The <code>twg</code> CLI was not found on <Var>{environmentName}</Var>. Install it, then
        refresh.
      </T>
    );
  }
  if (error.kind === "signed-out") {
    return (
      <T>
        <code>twg</code> is signed out on <Var>{environmentName}</Var>. Run <code>twg login</code>{" "}
        there, then refresh.
      </T>
    );
  }
  return error.message;
}

function RowMeta({
  parts,
  updatedAt,
}: {
  parts: ReadonlyArray<string | null>;
  updatedAt: string | null;
}) {
  const text = parts.filter((part) => part !== null && part !== "").join(" · ");
  return (
    <span className="flex min-w-0 items-center gap-1 text-2xs text-muted-foreground">
      {text ? <span className="truncate">{text}</span> : null}
      {text && updatedAt ? <span aria-hidden>·</span> : null}
      {updatedAt ? (
        <span className="shrink-0 whitespace-nowrap">
          <RelativeTime timestamp={updatedAt} />
        </span>
      ) : null}
    </span>
  );
}

function PullRequestRow({
  pullRequest,
  selected,
  pending,
  onSelect,
}: {
  pullRequest: MyWorkPullRequest;
  selected: boolean;
  pending: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={ROW_CLASS}
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
    >
      <span
        aria-hidden
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-2xs font-medium text-muted-foreground"
      >
        {authorInitials(pullRequest.author)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{pullRequest.title}</span>
        <RowMeta
          parts={[
            `${pullRequest.workspace}/${pullRequest.repo} #${pullRequest.number}`,
            pullRequest.author,
          ]}
          updatedAt={pullRequest.updatedAt}
        />
      </span>
      {pending ? <Spinner size="sm" tone="muted" /> : null}
      {pullRequest.draft ? (
        <Badge variant="warning" size="sm">
          <T context="pull request state">Draft</T>
        </Badge>
      ) : null}
    </button>
  );
}

function IssueTypeIcon({ issueType }: { issueType: string | null }) {
  const type = issueType?.toLowerCase() ?? "";
  if (type.includes("bug")) return <BugIcon aria-hidden className="size-4" />;
  if (type.includes("story")) return <BookmarkIcon aria-hidden className="size-4" />;
  if (type.includes("epic")) return <ZapIcon aria-hidden className="size-4" />;
  return <CircleCheckIcon aria-hidden className="size-4" />;
}

function issueStatusVariant(statusCategory: string | null) {
  if (statusCategory === "indeterminate") return "info";
  return statusCategory === "done" ? "success" : "secondary";
}

export function IssueStatusBadge({ issue }: { issue: MyWorkIssue }) {
  if (issue.status === null) return null;
  return (
    <Badge variant={issueStatusVariant(issue.statusCategory)} size="sm">
      {issue.status}
    </Badge>
  );
}

function IssueRow({
  issue,
  selected,
  onSelect,
}: {
  issue: MyWorkIssue;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={ROW_CLASS}
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
    >
      <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
        <IssueTypeIcon issueType={issue.issueType} />
        {issue.issueType ? <span className="sr-only">{issue.issueType}</span> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">
          <span className="font-semibold">{issue.key}</span> {issue.summary}
        </span>
        <RowMeta parts={[issue.project, issue.priority]} updatedAt={issue.updatedAt} />
      </span>
      <IssueStatusBadge issue={issue} />
    </button>
  );
}

function QueueSection({
  title,
  count,
  truncated,
  error,
  emptyText,
  children,
}: {
  title: ReactNode;
  count: number;
  truncated: boolean;
  error: ReactNode;
  emptyText: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className="flex items-center gap-2 px-2 text-sm font-medium">
        {title}
        <Badge variant="secondary" size="sm">
          {count}
        </Badge>
      </h2>
      {error ? (
        <p role="status" className="px-2 text-xs wrap-anywhere text-warning-foreground">
          {error}
        </p>
      ) : null}
      {count === 0 && !error && emptyText ? (
        <p className="px-2 text-sm text-muted-foreground">{emptyText}</p>
      ) : null}
      {children}
      {truncated ? (
        <p className="px-2 text-xs text-muted-foreground">
          <T>
            Showing the first <Var>{count}</Var>.
          </T>
        </p>
      ) : null}
    </section>
  );
}

export function MyWorkTabs({
  section,
  factory,
  onChange,
}: {
  section: MyWorkSection;
  factory: boolean;
  onChange: (section: MyWorkSection) => void;
}) {
  const gt = useGT();
  return (
    <nav aria-label={gt`My work`} className="min-w-0">
      <ToggleGroup
        className="max-w-full flex-wrap"
        value={[section]}
        onValueChange={([next]) => {
          if (next === "tickets" || next === "pull-requests" || (factory && next === "factory"))
            onChange(next);
        }}
      >
        <Toggle value="pull-requests">
          <T>Pull requests</T>
        </Toggle>
        <Toggle value="tickets">
          <T>Tickets</T>
        </Toggle>
        {factory ? (
          <Toggle value="factory">
            <T>Review factory</T>
          </Toggle>
        ) : null}
      </ToggleGroup>
    </nav>
  );
}

export function MyWorkQueue({
  section,
  result,
  hiddenCount,
  onEditRules,
  environmentName,
  selectedKey,
  busyPullRequestKeys,
  onSelect,
}: {
  section: Exclude<MyWorkSection, "factory">;
  result: MyWorkReady;
  hiddenCount: number;
  onEditRules: () => void;
  environmentName: string;
  selectedKey: string | null;
  /** Lower-case keys of the pull requests whose review is starting or at work. */
  busyPullRequestKeys: ReadonlySet<string>;
  onSelect: (key: string) => void;
}) {
  const m = useMessages();
  const { reviews, issues } = result;
  return section === "pull-requests" ? (
    <QueueSection
      title={<T>Review requests</T>}
      count={reviews.items.length}
      truncated={reviews.truncated && hiddenCount === 0}
      error={
        reviews.error ? (
          <MyWorkSourceErrorText error={reviews.error} environmentName={environmentName} />
        ) : null
      }
      emptyText={hiddenCount === 0 ? <T>No pull requests are waiting on your review.</T> : null}
    >
      {hiddenCount > 0 ? (
        <p className="px-2 text-xs text-muted-foreground">
          {reviews.truncated ? (
            <T>
              <Var>{hiddenCount}</Var> hidden by exclusion rules among the first{" "}
              <Var>{reviews.items.length + hiddenCount}</Var>.
            </T>
          ) : (
            <T>
              <Var>{hiddenCount}</Var> hidden by exclusion rules.
            </T>
          )}{" "}
          <InlineButton onClick={onEditRules}>
            <T>Edit rules</T>
          </InlineButton>
        </p>
      ) : null}
      {reviews.items.length > 0 ? (
        <ul className="flex flex-col">
          {reviews.items.map((pullRequest) => {
            const key = pullRequestSelectionKey(pullRequest);
            return (
              <li key={key}>
                <PullRequestRow
                  pullRequest={pullRequest}
                  selected={key === selectedKey}
                  pending={busyPullRequestKeys.has(myWorkPullRequestKey(pullRequest).toLowerCase())}
                  onSelect={() => onSelect(key)}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
    </QueueSection>
  ) : (
    <QueueSection
      title={<T>Assigned to me</T>}
      count={issues.items.length}
      truncated={issues.truncated}
      error={
        issues.error ? (
          <MyWorkSourceErrorText error={issues.error} environmentName={environmentName} />
        ) : null
      }
      emptyText={<T>No open Jira work is assigned to you.</T>}
    >
      {groupMyWorkIssues(issues.items).map((group) => (
        <div key={group.id} className="flex flex-col">
          <h3 className="px-2 pb-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
            {m(ISSUE_GROUP_LABELS[group.id])}
          </h3>
          <ul className="flex flex-col">
            {group.issues.map((issue) => {
              const key = issueSelectionKey(issue);
              return (
                <li key={key}>
                  <IssueRow
                    issue={issue}
                    selected={key === selectedKey}
                    onSelect={() => onSelect(key)}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </QueueSection>
  );
}
