import { ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveSpawnedSessionDock,
  isMinimizableSpawnedThread,
  type SpawnedSessionAttention,
} from "./spawnedSessionDock.logic";

const parentThreadId = ThreadId.make("parent");
const subagentLineage = {
  rootThreadId: parentThreadId,
  parentThreadId,
  relationshipToParent: "subagent",
} as const;

interface RowOverrides {
  readonly depth?: number;
  readonly active?: boolean;
  readonly thread?: boolean;
  readonly workflow?: boolean;
  readonly linked?: boolean;
  readonly attention?: SpawnedSessionAttention;
}

function row(key: string, overrides: RowOverrides = {}) {
  return {
    key,
    depth: overrides.depth ?? 0,
    active: overrides.active ?? false,
    childThreadId: overrides.thread === false ? null : ThreadId.make(key),
    workflowGroup: overrides.workflow ? {} : null,
    subagent: overrides.linked ? { remoteChild: {} } : null,
    childShell: overrides.thread === false ? null : { lineage: subagentLineage },
    attention: overrides.attention ?? null,
  };
}

const dock = (rows: ReadonlyArray<ReturnType<typeof row>>, totalCount = rows.length) =>
  deriveSpawnedSessionDock({ rows, totalCount, attentionOf: (entry) => entry.attention });

const chipKeys = (model: ReturnType<typeof dock>) => model?.chips.map((chip) => chip.key);

describe("deriveSpawnedSessionDock", () => {
  it("takes no space when the roster is empty", () => {
    expect(dock([])).toBeNull();
  });

  it("puts entries that need the human first, then live ones, then the rest in roster order", () => {
    const model = dock([
      row("finished-new"),
      row("running", { active: true }),
      row("finished-old"),
      row("asks", { attention: "user_input" }),
    ]);
    expect(chipKeys(model)).toEqual(["asks", "running", "finished-new"]);
    expect(model?.overflow).toEqual({ totalCount: 4, attention: null });
  });

  it("shows every entry without an overflow chip while they fit", () => {
    const model = dock([row("a"), row("b"), row("c")]);
    expect(chipKeys(model)).toEqual(["a", "b", "c"]);
    expect(model?.overflow).toBeNull();
  });

  it("keeps entries with no thread, workflow groups, linked delegates and nested entries in the roster", () => {
    const model = dock([
      row("local"),
      row("no-thread", { thread: false }),
      row("workflow", { workflow: true }),
      row("linked", { thread: false, linked: true }),
      row("grandchild", { depth: 1 }),
    ]);
    expect(chipKeys(model)).toEqual(["local"]);
    expect(model?.overflow).toEqual({ totalCount: 5, attention: null });
  });

  it("marks the overflow chip when an entry without a chip needs the human", () => {
    const model = dock([
      row("a", { active: true }),
      row("b", { active: true }),
      row("c", { active: true }),
      row("hidden-question", { depth: 1, attention: "user_input" }),
      row("hidden-approval", { depth: 1, attention: "approval" }),
    ]);
    expect(model?.overflow).toEqual({ totalCount: 5, attention: "approval" });
  });

  it("shows only the overflow chip when no entry can open on its own", () => {
    const model = dock([row("native", { thread: false })]);
    expect(model).toEqual({ chips: [], overflow: { totalCount: 1, attention: null } });
  });
});

describe("isMinimizableSpawnedThread", () => {
  it("covers subagent threads and leaves side chats, workflow steps and listed threads alone", () => {
    expect(isMinimizableSpawnedThread({ lineage: subagentLineage })).toBe(true);
    expect(isMinimizableSpawnedThread({ lineage: { ...subagentLineage, sideChat: true } })).toBe(
      false,
    );
    expect(
      isMinimizableSpawnedThread({ lineage: { ...subagentLineage, workflowStep: true } }),
    ).toBe(false);
    expect(
      isMinimizableSpawnedThread({
        lineage: { rootThreadId: parentThreadId, parentThreadId: null, relationshipToParent: null },
      }),
    ).toBe(false);
    expect(isMinimizableSpawnedThread(null)).toBe(false);
  });
});
