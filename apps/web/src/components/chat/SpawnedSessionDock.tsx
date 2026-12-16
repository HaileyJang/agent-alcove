import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import {
  deriveThreadSubagentsOverview,
  type ThreadSubagentOverviewRow,
} from "@t3tools/client-runtime/state/thread-subagents";
import { subagentRequest } from "@t3tools/client-runtime/state/threads";
import type {
  NodeId,
  OrchestrationV2ThreadShell,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { UsersIcon } from "lucide-react";

import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useHiddenThreadKeys, useQuietThreadProjection } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";

import { Button } from "../ui/button";
import { ThreadRelationshipIcon, threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";
import { focusOpenedPanelThread } from "./ThreadSubagentsPanel";
import { EnvironmentSubagentAvatar } from "./V2LifecycleRow";
import {
  deriveSpawnedSessionDock,
  spawnedSessionRawTitle,
  type SpawnedSessionAttention,
} from "./spawnedSessionDock.logic";

const attentionOf = (row: ThreadSubagentOverviewRow): SpawnedSessionAttention | null =>
  row.childShell === null ? null : subagentRequest(row.childShell);

function AttentionDot() {
  return <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />;
}

function SpawnedSessionChip(props: {
  readonly threadRef: ScopedThreadRef;
  readonly row: ThreadSubagentOverviewRow;
  readonly childThreadId: ThreadId;
  readonly open: boolean;
  readonly onOpen: (childThreadId: ThreadId, intent: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const { row, childThreadId } = props;
  const { subagent, childShell } = row;
  const title = formatSubagentDisplayTitle(spawnedSessionRawTitle(row) ?? gt`Subagent`);
  const selection =
    subagent?.origin === "app_owned" ? childShell?.modelSelection : subagent?.modelSelection;
  const providerInstanceId =
    selection?.instanceId ?? subagent?.providerInstanceId ?? childShell?.providerInstanceId;
  const attention = attentionOf(row);
  const status =
    attention === "approval"
      ? gt`Needs approval`
      : attention === "user_input"
        ? gt`Needs input`
        : threadRelationshipStatusLabel(row.status, m);

  return (
    <Button
      variant="outline"
      size="sm-pill"
      className="min-w-0 max-w-56 shrink"
      data-spawned-session-chip={childThreadId}
      data-open={props.open ? "true" : undefined}
      aria-label={gt`Open ${{ title }}, ${{ status }}`}
      {...trigger((intent) => props.onOpen(childThreadId, intent))}
    >
      {providerInstanceId ? (
        <EnvironmentSubagentAvatar
          environmentId={props.threadRef.environmentId}
          providerInstanceId={providerInstanceId}
          driver={subagent?.driver}
          status={row.status}
        />
      ) : (
        <ThreadRelationshipIcon driver={subagent?.driver} status={row.status} />
      )}
      <span className="min-w-0 truncate">{title}</span>
      <span
        className={cn(
          "shrink-0 text-2xs",
          attention !== null
            ? "text-warning"
            : row.status === "failed"
              ? "text-destructive"
              : "text-muted-foreground",
        )}
      >
        {status}
      </span>
      {props.open ? (
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary/70" />
      ) : null}
    </Button>
  );
}

/**
 * The sessions an agent spawned from this thread, minimized: one chip each, above the composer.
 * A chip opens its session the way the Subagents roster does, and the last chip opens the roster.
 */
export function SpawnedSessionDock(props: {
  readonly threadRef: ScopedThreadRef;
  readonly shells: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly reopenedRemoteTaskIds: ReadonlySet<NodeId>;
  readonly onOpenRoster: () => void;
}) {
  const { threadRef } = props;
  const { environmentId, threadId } = threadRef;
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  // The quiet projection, as the roster reads it: the parent's own streaming does not re-derive.
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const hiddenKeys = useHiddenThreadKeys();
  const openSurfaces = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, threadRef).surfaces,
  );

  const overview = deriveThreadSubagentsOverview({
    currentThreadId: threadId,
    projection,
    shells: props.shells,
    reopenedRemoteTaskIds: props.reopenedRemoteTaskIds,
    isThreadHidden: (targetId) => hiddenKeys.has(threadKey({ environmentId, threadId: targetId })),
    resolve: m,
  });
  const dock = deriveSpawnedSessionDock({
    rows: overview.rows,
    totalCount: overview.totalCount,
    attentionOf,
  });
  if (dock === null) return null;

  const openSession = (childThreadId: ThreadId, intent: SideThreadOpenIntent) => {
    const target = openSideThread({
      threadRef: scopeThreadRef(environmentId, childThreadId),
      panelRef: threadRef,
      intent,
      navigate: (ref) =>
        void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) }),
    });
    if (target === "panel") focusOpenedPanelThread(threadRef, childThreadId);
  };
  const { overflow } = dock;

  return (
    <div
      role="group"
      aria-label={gt`Spawned agents`}
      data-testid="spawned-session-dock"
      className="mb-1.5 flex min-w-0 items-center gap-1.5 px-1"
    >
      {dock.chips.map((row) =>
        row.childThreadId === null ? null : (
          <SpawnedSessionChip
            key={row.key}
            threadRef={threadRef}
            row={row}
            childThreadId={row.childThreadId}
            open={openSurfaces.some((surface) => surface.id === `thread:${row.childThreadId}`)}
            onOpen={openSession}
          />
        ),
      )}
      {overflow !== null ? (
        <Button
          variant="outline"
          size="sm-pill"
          className="shrink-0"
          data-spawned-session-overflow="true"
          onClick={props.onOpenRoster}
        >
          <UsersIcon />
          {gt`All agents (${{ count: overflow.totalCount }})`}
          {overflow.attention !== null ? (
            <>
              <AttentionDot />
              <span className="sr-only">
                {overflow.attention === "approval" ? gt`Needs approval` : gt`Needs input`}
              </span>
            </>
          ) : null}
        </Button>
      ) : null}
    </div>
  );
}
