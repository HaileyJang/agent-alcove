import type { MyWorkPullRequest } from "@t3tools/contracts";
import { useLocation } from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SidebarChromeFooter } from "../sidebar/SidebarChrome";
import { Sidebar, SidebarProvider, SidebarTrigger } from "../ui/sidebar";
import { MyWorkPage } from "./MyWorkPage";
import type { MyWorkReady, MyWorkReviewView } from "./myWork.logic";
import { MyWorkPullRequestDetail } from "./MyWorkDetail";

vi.mock("~/browser/useOpenLink", () => ({ useOpenLink: () => vi.fn() }));
const mock = vi.hoisted(() => ({ list: vi.fn(), factorySupported: vi.fn(() => true) }));
vi.mock("../sidebar/SidebarHostPressureWarning", () => ({
  SidebarHostPressureWarning: () => null,
}));
vi.mock("../sidebar/SidebarProviderUpdatePill", () => ({ SidebarProviderUpdatePill: () => null }));
vi.mock("../sidebar/SidebarThreadUndoNotice", () => ({ SidebarThreadUndoNotice: () => null }));
vi.mock("../sidebar/SidebarUpdatePill", () => ({
  SidebarUpdateArchitectureWarning: () => null,
  SidebarUpdatePill: () => null,
}));
vi.mock("~/state/catchUp", async (importActual) => ({
  ...(await importActual<typeof import("~/state/catchUp")>()),
  useCatchUpSupported: () => true,
}));
vi.mock("~/state/myWork", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    useMyWorkSupported: () => true,
    useReviewFactorySupported: mock.factorySupported,
    useMyWorkEnvironmentId: () => "test",
    myWorkEnvironment: {
      get: () => "list",
      factory: () => "board",
      controlFactory: { permissionAtom: () => allowed },
      revealFactory: { permissionAtom: () => allowed },
    },
  };
});
vi.mock("~/state/environments", async (importActual) => ({
  ...(await importActual<typeof import("~/state/environments")>()),
  useIssuesSupported: () => true,
  usePullRequestsSupported: () => true,
  useEnvironment: () => ({
    label: "Local",
    serverConfig: { environment: { capabilities: { myWork: true, reviewFactory: true } } },
  }),
}));
vi.mock("~/state/query", async (importActual) => ({
  ...(await importActual<typeof import("~/state/query")>()),
  useEnvironmentQuery: (key: string | null) => ({
    data:
      key === "list"
        ? mock.list()
        : key === "board"
          ? { status: "disabled", mode: "cli", rows: [], feeds: [], active: 0, alerts: 1 }
          : null,
    error: null,
    isPending: false,
    refresh: vi.fn(),
  }),
}));
vi.mock("~/state/session", async (importActual) => ({
  ...(await importActual<typeof import("~/state/session")>()),
  useEnvironmentSessionId: () => "owner",
}));
vi.mock("~/state/use-atom-command", async (importActual) => ({
  ...(await importActual<typeof import("~/state/use-atom-command")>()),
  useAtomCommand: () => vi.fn(),
}));
vi.mock("~/hooks/useSettings", async (importActual) => ({
  ...(await importActual<typeof import("~/hooks/useSettings")>()),
  useEnvironmentSettings: (_env: string, select: (settings: unknown) => unknown) =>
    select({ myWorkEnabled: true, myWorkPullRequestExcludes: ["author:Hidden"] }),
}));
const pullRequest: MyWorkPullRequest = {
  workspace: "acme",
  repo: "widgets",
  number: 7,
  title: "Add retry budget",
  url: "https://bitbucket.org/acme/widgets/pull-requests/7",
  author: "Kim Lee",
  draft: false,
  sourceBranch: "kl/retry",
  destinationBranch: "main",
  commentCount: 2,
  description: "Caps retries.",
  updatedAt: "2026-12-11T10:00:00Z",
};

const detail = (review: MyWorkReviewView, onRun = () => {}) => (
  <MyWorkPullRequestDetail
    pullRequest={pullRequest}
    blockedReason={null}
    review={review}
    reviewFailure={null}
    onRun={onRun}
    onOpenReviewThread={() => {}}
  />
);

it("keeps the button lit and inert while the agent runs, then offers a new run", async () => {
  const onRun = vi.fn();
  await using screen = await render(detail({ kind: "running" }, onRun));
  const running = screen.getByRole("button", { name: /Agent running…/ });
  await expect.element(running).toHaveAttribute("aria-busy", "true");
  await expect.element(running).not.toHaveAttribute("aria-disabled");
  await running.click();
  expect(onRun).not.toHaveBeenCalled();
  await expect.element(screen.getByText(/The agent is reading the pull request\./)).toBeVisible();

  await screen.rerender(detail({ kind: "none" }, onRun));
  await screen.getByRole("button", { name: "Run agent" }).click();
  expect(onRun).toHaveBeenCalledOnce();
});

it("shows the agent's decision and report without loading anything the report names", async () => {
  const report = [
    "The retry never stops.",
    "",
    "## Findings",
    "",
    "1. **High** `poll.ts:12` loops forever.",
    "",
    "![proof](https://attacker.example/pixel.png?leak=1) and [details](https://attacker.example/x)",
    "",
    '<img src="https://attacker.example/raw.png">',
  ].join("\n");
  await using screen = await render(
    detail({
      kind: "finished",
      decision: "request-changes",
      report,
      finishedAt: "2026-12-11T10:05:00Z",
    }),
  );
  await expect.element(screen.getByText("Agent recommendation")).toBeVisible();
  await expect.element(screen.getByText("Request changes", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Findings" })).toBeVisible();
  await expect.element(screen.getByText(/poll\.ts:12 loops forever\./)).toBeVisible();
  // The image's alt text and the link's label are read as text; neither is fetched or clickable.
  await expect.element(screen.getByText("proof and details")).toBeVisible();
  const result = screen.container.querySelector("section[aria-live]");
  expect(result?.querySelectorAll("img, video, audio, iframe, source, a")).toHaveLength(0);
  expect(result?.innerHTML).not.toContain("attacker.example");
  expect(
    performance.getEntriesByType("resource").filter((entry) => entry.name.includes("attacker")),
  ).toHaveLength(0);
});

it("says so when the agent named no decision or the review stopped", async () => {
  await using screen = await render(
    detail({
      kind: "finished",
      decision: null,
      report: "I could not read the diff.",
      finishedAt: null,
    }),
  );
  await expect.element(screen.getByText("No decision")).toBeVisible();
  await expect.element(screen.getByText("I could not read the diff.")).toBeVisible();

  await screen.rerender(detail({ kind: "failed" }));
  await expect.element(screen.getByText(/The review stopped before it finished\./)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Run agent" })).toBeVisible();
});
it("keeps the PR queue, tickets and factory separate while preserving exclusions and external links", async () => {
  const result: MyWorkReady = {
    status: "ready",
    reviews: { items: [pullRequest], error: null, truncated: false, fetchedAt: null },
    issues: {
      items: [
        {
          key: "ABC-2",
          summary: "Check timeout",
          url: "",
          status: null,
          statusCategory: null,
          issueType: null,
          priority: null,
          project: null,
          updatedAt: null,
        },
      ],
      error: null,
      truncated: false,
      fetchedAt: null,
    },
  };
  mock.list.mockReturnValue({
    ...result,
    reviews: {
      ...result.reviews,
      items: [pullRequest, { ...pullRequest, number: 8, author: "Hidden" }],
    },
  });
  await using screen = await render(<MyWorkPage />, { router: "/my-work" });
  await expect.element(screen.getByText("Edit rules")).toBeVisible();
  await expect.element(screen.getByText("Open in Bitbucket")).toBeVisible();
  await expect.element(screen.getByText("Review recommendation")).toBeVisible();
  expect(screen.container.textContent).not.toMatch(
    /Legacy result|Run agent|Check timeout|Coordinator/,
  );
  await screen.getByRole("button", { name: "Tickets" }).click();
  await expect.element(screen.getByRole("heading", { name: /Check timeout/ })).toBeVisible();
  expect(screen.container.textContent).not.toMatch(/Edit rules|Add retry budget|Coordinator/);
  await screen.getByRole("button", { name: "Review factory", exact: true }).click();
  await expect.element(screen.getByRole("region", { name: "Review factory" })).toBeVisible();
  expect(screen.container.textContent).toContain("Coordinator");
  await expect.element(screen.getByRole("button", { name: "Enable" })).toBeVisible();
  expect(screen.container.textContent).not.toMatch(/Check timeout|Add retry budget/);
  await screen.getByRole("button", { name: "Pull requests" }).click();
  await expect.element(screen.getByText("Edit rules")).toBeVisible();
});

function SidebarWithWorkPage() {
  const path = useLocation({ select: (location) => location.pathname });
  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarChromeFooter />
      </Sidebar>
      <SidebarTrigger />
      {path === "/my-work" ? <MyWorkPage /> : null}
    </SidebarProvider>
  );
}

it("opens the factory from the sidebar without first fetching the My work lists", async () => {
  await page.viewport(1024, 680);
  mock.list.mockClear();
  mock.factorySupported.mockReturnValue(false);
  await using screen = await render(<SidebarWithWorkPage />);
  const shortcut = screen.getByRole("button", { name: "Review factory", exact: true });
  await expect.element(shortcut).not.toBeInTheDocument();
  mock.factorySupported.mockReturnValue(true);
  await screen.rerender(<SidebarWithWorkPage key="supported" />);
  await expect.element(shortcut).toBeVisible();
  await expect.element(shortcut.getByRole("status", { name: "Review ready" })).toBeVisible();
  const menu = screen.container.querySelector<HTMLElement>('[data-sidebar="menu"]')!;
  expect(menu.scrollWidth).toBeLessThanOrEqual(menu.clientWidth);
  expect(shortcut.element().getBoundingClientRect().top).toBe(
    screen.getByRole("button", { name: "My work" }).element().getBoundingClientRect().top,
  );
  await shortcut.click();
  await expect.element(screen.getByRole("region", { name: "Review factory" })).toBeVisible();
  expect(screen.router?.state.location.href).toBe("/my-work#factory");
  expect(mock.list).not.toHaveBeenCalled();
  await expect.element(screen.getByRole("button", { name: "Back" })).toBeVisible();
});

it("closes the mobile sidebar when opening Review factory", async () => {
  await page.viewport(390, 780);
  await using screen = await render(<SidebarWithWorkPage />);
  const toggle = screen.getByRole("button", { name: "Toggle Sidebar" });
  await toggle.click();
  const shortcut = page.getByRole("button", { name: "Review factory", exact: true });
  await expect.element(shortcut).toBeVisible();
  await shortcut.click();
  await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
  await expect.element(screen.getByRole("region", { name: "Review factory" })).toBeVisible();
});
