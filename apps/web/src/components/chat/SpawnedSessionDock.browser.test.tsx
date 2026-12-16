import "~/index.css";
import { EnvironmentId, ThreadId, type OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

vi.mock(import("../../state/entities"), () => ({
  useQuietThreadProjection: (() => null) as never,
  useHiddenThreadKeys: (() => new Set()) as never,
}));
vi.mock(import("./V2LifecycleRow"), () => ({
  EnvironmentSubagentAvatar: (() => null) as never,
}));
vi.mock(import("./ThreadSubagentsPanel"), () => ({
  focusOpenedPanelThread: (() => undefined) as never,
}));

import { scopeThreadRef } from "@t3tools/client-runtime/environment";

import { render } from "../../../test/render";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { MinimizeSessionButton } from "./MinimizeSessionButton";
import { SpawnedSessionDock } from "./SpawnedSessionDock";

const environmentId = EnvironmentId.make("environment");
const parentId = ThreadId.make("parent");
const parentRef = scopeThreadRef(environmentId, parentId);

function childShell(
  id: string,
  title: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    id: ThreadId.make(id),
    title,
    status: "completed",
    activityRunStatus: null,
    creationSource: "mcp",
    lineage: { rootThreadId: parentId, parentThreadId: parentId, relationshipToParent: "subagent" },
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    ...overrides,
  } as never;
}

const openSurfaceIds = () =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, parentRef).surfaces.map(
    (surface) => surface.id,
  );

it("keeps spawned agents as chips that open, minimize and overflow into the roster", async () => {
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  await page.viewport(420, 700);
  const onOpenRoster = vi.fn();
  const shells = [
    childShell(
      "a-done",
      "Review the retry helper for the payments service and report every finding",
    ),
    childShell("b-running", "Codex partner", { status: "running", activityRunStatus: "running" }),
    childShell("c-done", "Docs pass"),
    childShell("d-asks", "Migration check", {
      status: "running",
      activityRunStatus: "running",
      pendingRuntimeRequest: { kind: "approval" } as never,
    }),
    childShell("e-done", "Lint pass"),
  ];

  await using screen = await render(
    <div className="w-96">
      <SpawnedSessionDock
        threadRef={parentRef}
        shells={shells}
        reopenedRemoteTaskIds={new Set()}
        onOpenRoster={onOpenRoster}
      />
      <MinimizeSessionButton
        onMinimize={() => useRightPanelStore.getState().closeSurface(parentRef, "thread:b-running")}
      />
    </div>,
    { router: "/environment/parent" },
  );

  const dock = screen.getByRole("group", { name: "Spawned agents" });
  await expect.element(dock).toBeVisible();
  const chips = dock.getByRole("button", { name: /^Open / });
  await expect.element(chips.first()).toHaveAccessibleName("Open Migration check, Needs approval");
  await expect.element(chips.nth(1)).toHaveAccessibleName("Open Codex partner, Running");
  expect(chips.elements()).toHaveLength(3);
  const dockElement = dock.element();
  expect(dockElement.scrollWidth).toBeLessThanOrEqual(dockElement.clientWidth);

  await chips.nth(1).click();
  expect(openSurfaceIds()).toEqual(["thread:b-running"]);
  await expect.element(chips.nth(1)).toHaveAttribute("data-open", "true");

  await screen.getByRole("button", { name: "Minimize" }).click();
  expect(openSurfaceIds()).toEqual([]);
  await expect.element(chips.nth(1)).not.toHaveAttribute("data-open");

  await dock.getByRole("button", { name: "All agents (5)" }).click();
  expect(onOpenRoster).toHaveBeenCalledOnce();
});
