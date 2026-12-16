import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { myWorkPullRequestKey } from "@t3tools/client-runtime/state/my-work";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type MyWorkPullRequest,
} from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { InboxIcon } from "lucide-react";
import { type ReactNode, useContext, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { isElectron } from "~/env";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useQuietThreadShells } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { myWorkEnvironment, useMyWorkEnvironmentId } from "~/state/myWork";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { buildThreadRouteParams } from "~/threadRoutes";

import {
  canRunMyWorkReview,
  filterMyWorkReviews,
  isReviewThreadRunning,
  myWorkLocation,
  type MyWorkSection,
  MY_WORK_REVIEW_MODEL_REASON,
  type MyWorkReady,
  resolveMyWorkSelection,
  resolveMyWorkViewState,
  reviewThreadPullRequestKey,
} from "./myWork.logic";
import { MyWorkIssueDetail, MyWorkPullRequestDetail, PullRequestPane } from "./MyWorkDetail";
import { MyWorkQueue, MyWorkSourceErrorText, MyWorkTabs } from "./MyWorkQueue";
import { FactoryRecommendation, ReviewFactoryPanel } from "./ReviewFactoryPanel";
import { useMyWorkReview } from "./useMyWorkReview";
import { useScratchThreadModel } from "./useScratchThreadModel";
import { useStartMyWorkReview } from "./useStartMyWorkReview";

function MyWorkShell({ controls, children }: { controls?: ReactNode; children: ReactNode }) {
  const gt = useGT();
  return (
    <SidebarInset
      {...workspaceAreaProps("my-work", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="@container/my-work flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`My work breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T>My work</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="min-w-0 flex-1" />
          {controls ? (
            <div className="flex min-w-0 items-center gap-2 [-webkit-app-region:no-drag]">
              {controls}
            </div>
          ) : null}
        </WorkspacePageHeader>
        <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
            {children}
          </WorkspacePageContainer>
        </div>
      </div>
    </SidebarInset>
  );
}

function CheckedAgo({ timestamp }: { timestamp: string }) {
  const gt = useGT();
  const relative = useRelativeTimeState(timestamp);
  return relative.status === "relative" ? ` · ${gt`checked ${{ time: relative.label }}`}` : null;
}

function StateMessage({ children }: { children: ReactNode }) {
  return (
    <Empty role="status">
      <EmptyHeader>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function TurnOnCard({
  environmentId,
  environmentName,
  onTurnedOn,
}: {
  environmentId: EnvironmentId;
  environmentName: string;
  onTurnedOn: () => void;
}) {
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const [saving, setSaving] = useState(false);
  const turnOn = () => {
    setSaving(true);
    updateSettings(
      { myWorkEnabled: true },
      {
        onSaved: () => {
          setSaving(false);
          onTurnedOn();
        },
        onFailed: () => setSaving(false),
      },
    );
  };
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <InboxIcon />
        </EmptyMedia>
        <EmptyTitle>
          <T>Turn on My work</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>
            Shows the Jira work assigned to you and the pull requests waiting on your review, read
            with the <code>twg</code> CLI that is signed in on <Var>{environmentName}</Var>.
            Everyone who can view this environment, including paired devices, will see these lists.
          </T>
        </EmptyDescription>
      </EmptyHeader>
      {canWriteSettings ? (
        <EmptyContent>
          <Button disabled={saving} onClick={turnOn}>
            {saving ? <Spinner /> : null}
            <T>Turn on</T>
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}

function LegacyReviewList({
  environmentId,
  environmentName,
  scratchWorkspaceRoot,
  selectedPullRequest,
  render,
}: {
  environmentId: EnvironmentId;
  environmentName: string;
  scratchWorkspaceRoot: string | undefined;
  selectedPullRequest: MyWorkPullRequest | null;
  render: (busy: ReadonlySet<string>, detail: ReactNode) => ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const model = useScratchThreadModel(environmentId, scratchWorkspaceRoot);
  const modelSelection =
    model !== null && canRunMyWorkReview(model.driver) ? model.selection : null;
  const review = useStartMyWorkReview(environmentId);
  const navigate = useNavigate();
  const selectedReviewKey =
    selectedPullRequest === null ? null : myWorkPullRequestKey(selectedPullRequest);
  const startingReview =
    selectedReviewKey !== null && review.pendingKeys.includes(selectedReviewKey);
  const selectedReview = useMyWorkReview({
    environmentId,
    pullRequest: selectedPullRequest,
    starting: startingReview,
    startedThreadId:
      selectedReviewKey === null ? null : (review.startedThreadIds.get(selectedReviewKey) ?? null),
  });
  const threads = useQuietThreadShells();
  // Rows with a review starting or at work, by lower-case key: a thread id holds it that way.
  const busyPullRequestKeys = new Set([
    ...review.pendingKeys.map((key) => key.toLowerCase()),
    ...threads.flatMap((thread) => {
      const key =
        thread.environmentId === environmentId ? reviewThreadPullRequestKey(thread) : null;
      return key !== null && isReviewThreadRunning(thread) ? [key] : [];
    }),
  ]);
  // Until a start answers, the only thread known is the previous review's.
  const reviewThreadId = startingReview ? null : selectedReview.threadId;
  const canStartReview = useAtomValue(myWorkEnvironment.startReview.permissionAtom(environmentId));
  const blockedReason = !canStartReview
    ? gt`This connection lacks permission to start reviews on ${{ environment: environmentName }}.`
    : modelSelection === null
      ? m(MY_WORK_REVIEW_MODEL_REASON)
      : null;
  return render(
    busyPullRequestKeys,
    selectedPullRequest ? (
      <MyWorkPullRequestDetail
        pullRequest={selectedPullRequest}
        blockedReason={blockedReason}
        review={selectedReview.view}
        reviewFailure={selectedReview.failure}
        onRun={() => {
          if (canStartReview && modelSelection !== null) {
            void review.start(selectedPullRequest, modelSelection);
          }
        }}
        onOpenReviewThread={
          reviewThreadId === null
            ? null
            : () =>
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(scopeThreadRef(environmentId, reviewThreadId)),
                })
        }
      />
    ) : null,
  );
}

const noBusyReviews = new Set<string>();
function MyWorkLists({
  section,
  factory,
  selectedKey,
  onSelect,
  environmentId,
  environmentName,
  scratchWorkspaceRoot,
  result: unfiltered,
}: {
  environmentId: EnvironmentId;
  environmentName: string;
  scratchWorkspaceRoot: string | undefined;
  section: Exclude<MyWorkSection, "factory">;
  factory: boolean;
  selectedKey: string | null;
  onSelect: (key: string) => void;
  result: MyWorkReady;
}) {
  const navigate = useNavigate();
  const rules = useEnvironmentSettings(
    environmentId,
    (settings) => settings.myWorkPullRequestExcludes,
  );
  const result = filterMyWorkReviews(unfiltered, rules);
  const hiddenCount = unfiltered.reviews.items.length - result.reviews.items.length;
  const detailRef = useRef<HTMLDivElement>(null);
  const select = (key: string) => {
    // On a narrow page the detail sits under the lists, where a new selection would go unseen.
    flushSync(() => onSelect(key));
    detailRef.current?.scrollIntoView({ block: "nearest" });
  };
  const selection = resolveMyWorkSelection(result, selectedKey, section);
  const render = (busyPullRequestKeys: ReadonlySet<string>, detail: ReactNode) => (
    <div className="grid min-w-0 gap-6 @3xl/my-work:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <MyWorkQueue
        section={section}
        result={result}
        hiddenCount={hiddenCount}
        onEditRules={() =>
          void navigate({
            to: "/settings/source-control",
            search: { machine: environmentId },
            hash: "my-work-pr-exclusions",
            hashScrollIntoView: false,
          })
        }
        environmentName={environmentName}
        selectedKey={selection?.key ?? null}
        busyPullRequestKeys={busyPullRequestKeys}
        onSelect={select}
      />
      {/* Beside the lists the pane stays in view, so a long report scrolls inside it. */}
      <div
        ref={detailRef}
        className="min-w-0 @3xl/my-work:sticky @3xl/my-work:top-6 @3xl/my-work:max-h-[calc(100dvh-7rem)] @3xl/my-work:self-start @3xl/my-work:overflow-y-auto"
      >
        {detail}
        {selection?.kind === "issue" ? <MyWorkIssueDetail issue={selection.issue} /> : null}
      </div>
    </div>
  );
  if (section === "pull-requests" && !factory)
    return (
      <LegacyReviewList
        environmentId={environmentId}
        environmentName={environmentName}
        scratchWorkspaceRoot={scratchWorkspaceRoot}
        selectedPullRequest={selection?.kind === "pullRequest" ? selection.pullRequest : null}
        render={render}
      />
    );
  return render(
    noBusyReviews,
    selection?.kind === "pullRequest" ? (
      <PullRequestPane pullRequest={selection.pullRequest}>
        <FactoryRecommendation
          key={selection.key}
          environmentId={environmentId}
          pullRequest={selection.pullRequest}
          onOpen={() =>
            void navigate({ to: "/my-work", hash: "factory", hashScrollIntoView: false })
          }
        />
      </PullRequestPane>
    ) : null,
  );
}

function MyWorkEnvironmentPage({ environmentId }: { environmentId: EnvironmentId }) {
  const registry = useContext(RegistryContext);
  const hash = useLocation({ select: (location) => location.hash });
  const navigate = useNavigate();
  const [selections, setSelections] = useState<Partial<Record<MyWorkSection, string>>>({});
  const environment = useEnvironment(environmentId);
  const environmentName = environment?.label ?? environmentId;
  const serverConfig = environment?.serverConfig ?? null;
  const supported =
    serverConfig === null ? null : serverConfig.environment.capabilities.myWork === true;
  const enabled = useEnvironmentSettings(environmentId, (settings) => settings.myWorkEnabled);
  const factory = serverConfig?.environment.capabilities.reviewFactory === true;
  const { section, focus } = myWorkLocation(hash, factory);
  const reads = section !== "factory" && supported === true && enabled;
  const query = useEnvironmentQuery(reads ? myWorkEnvironment.get(environmentId) : null);
  const view = resolveMyWorkViewState({
    supported,
    enabled,
    result: query.data,
    error: query.error,
  });
  const refresh = () => myWorkEnvironment.refresh(registry, environmentId);
  const checkedAt =
    query.data?.status === "ready"
      ? (section === "tickets" ? query.data.issues : query.data.reviews).fetchedAt
      : null;

  return (
    <MyWorkShell
      controls={
        reads && view.kind !== "turnOn" ? (
          <>
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {environmentName}
              {checkedAt ? <CheckedAgo timestamp={checkedAt} /> : null}
            </span>
            <Button size="sm" variant="outline" onClick={refresh} disabled={query.isPending}>
              <RefreshIcon refreshing={query.isPending} />
              <T>Refresh</T>
            </Button>
          </>
        ) : null
      }
    >
      <MyWorkTabs
        section={section}
        factory={factory}
        onChange={(next) =>
          void navigate({ to: "/my-work", hash: next, hashScrollIntoView: false })
        }
      />
      {section === "factory" ? (
        <ReviewFactoryPanel key={focus} focus={focus} environmentId={environmentId} />
      ) : (
        <>
          {view.kind === "loading" ? (
            <Empty>
              <Spinner size="lg" tone="muted" />
            </Empty>
          ) : null}
          {view.kind === "unsupported" ? (
            <StateMessage>
              <T>This environment's server does not support My work. Update it to use this page.</T>
            </StateMessage>
          ) : null}
          {view.kind === "turnOn" ? (
            <TurnOnCard
              environmentId={environmentId}
              environmentName={environmentName}
              onTurnedOn={refresh}
            />
          ) : null}
          {view.kind === "failed" ? <StateMessage>{view.message}</StateMessage> : null}
          {view.kind === "sourceUnavailable" ? (
            <StateMessage>
              <MyWorkSourceErrorText error={view.error} environmentName={environmentName} />
            </StateMessage>
          ) : null}
          {view.kind === "ready" ? (
            <MyWorkLists
              section={section}
              factory={factory}
              selectedKey={selections[section] ?? null}
              onSelect={(key) => setSelections({ ...selections, [section]: key })}
              environmentId={environmentId}
              environmentName={environmentName}
              scratchWorkspaceRoot={serverConfig?.scratchWorkspaceRoot}
              result={view.result}
            />
          ) : null}
        </>
      )}
    </MyWorkShell>
  );
}

export function MyWorkPage() {
  const environmentId = useMyWorkEnvironmentId();
  if (environmentId === null) {
    return (
      <MyWorkShell>
        <StateMessage>
          <T>Connect to an environment to see your work.</T>
        </StateMessage>
      </MyWorkShell>
    );
  }
  return <MyWorkEnvironmentPage key={environmentId} environmentId={environmentId} />;
}
