import { promptTitle } from "@t3tools/client-runtime/state/subagentRuntime";
import type { ThreadSubagentOverviewRow } from "@t3tools/client-runtime/state/thread-subagents";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";

const SPAWNED_SESSION_DOCK_CHIP_LIMIT = 3;

export type SpawnedSessionAttention = "approval" | "user_input";

/**
 * The one rule for what Agent Alcove can minimize: a thread an agent spawned as a subagent. Side
 * chats close through their own control, and workflow steps live inside their run.
 */
export function isMinimizableSpawnedThread(
  thread: Pick<OrchestrationV2ThreadShell, "lineage"> | null | undefined,
): boolean {
  return (
    thread != null &&
    thread.lineage.relationshipToParent === "subagent" &&
    thread.lineage.sideChat !== true &&
    thread.lineage.workflowStep !== true
  );
}

type DockRow = Pick<ThreadSubagentOverviewRow, "key" | "depth" | "childThreadId" | "active"> & {
  readonly workflowGroup: object | null;
  readonly subagent: { readonly remoteChild?: object | undefined } | null;
  readonly childShell: Pick<OrchestrationV2ThreadShell, "lineage"> | null;
};

/**
 * Whether a roster entry gets its own chip: a direct entry with a local child thread. Entries
 * without a thread, workflow groups and linked-machine delegates stay in the roster.
 */
function isDockChipRow(row: DockRow): boolean {
  return (
    row.depth === 0 &&
    row.childThreadId !== null &&
    row.workflowGroup === null &&
    row.subagent?.remoteChild === undefined &&
    // The shell can leave an idle subagent out; its roster entry still names a thread to open.
    (row.childShell === null || isMinimizableSpawnedThread(row.childShell))
  );
}

const strongerAttention = (
  left: SpawnedSessionAttention | null,
  right: SpawnedSessionAttention | null,
): SpawnedSessionAttention | null =>
  left === "approval" || right === "approval" ? "approval" : (left ?? right);

export interface SpawnedSessionDockModel<Row> {
  readonly chips: ReadonlyArray<Row>;
  /** Set when the roster holds entries the chips do not show. */
  readonly overflow: {
    readonly totalCount: number;
    readonly attention: SpawnedSessionAttention | null;
  } | null;
}

/**
 * Chips for the entries that need the human, then live ones, then the rest, in the roster's own
 * order within each. Null when the roster is empty, so the dock takes no space.
 */
export function deriveSpawnedSessionDock<Row extends DockRow>(input: {
  readonly rows: ReadonlyArray<Row>;
  readonly totalCount: number;
  readonly attentionOf: (row: Row) => SpawnedSessionAttention | null;
}): SpawnedSessionDockModel<Row> | null {
  const { rows, attentionOf } = input;
  if (rows.length === 0) return null;
  const chips = rows
    .filter(isDockChipRow)
    .map((row, index) => ({
      row,
      index,
      rank: attentionOf(row) !== null ? 0 : row.active ? 1 : 2,
    }))
    .toSorted((left, right) => left.rank - right.rank || left.index - right.index)
    .slice(0, SPAWNED_SESSION_DOCK_CHIP_LIMIT)
    .map((entry) => entry.row);
  const totalCount = Math.max(input.totalCount, rows.length);
  if (totalCount <= chips.length) return { chips, overflow: null };
  const shown = new Set(chips.map((row) => row.key));
  const attention = rows.reduce<SpawnedSessionAttention | null>(
    (acc, row) => (shown.has(row.key) ? acc : strongerAttention(acc, attentionOf(row))),
    null,
  );
  return { chips, overflow: { totalCount, attention } };
}

const nonEmpty = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

/** The roster's title for an entry, before display formatting; null when it has none. */
export function spawnedSessionRawTitle(row: {
  readonly childShell: { readonly title: string } | null;
  readonly subagent: { readonly title: string | null; readonly prompt: string } | null;
}): string | null {
  const prompt = nonEmpty(row.subagent?.prompt);
  return (
    nonEmpty(row.childShell?.title) ??
    nonEmpty(row.subagent?.title) ??
    (prompt === null ? null : promptTitle(prompt))
  );
}
