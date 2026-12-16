import {
  EnvironmentId,
  type MyWorkPullRequest,
  type ReviewFactoryBoard,
  type ReviewFactoryRun,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { FactoryRecommendation, ReviewFactoryPanel } from "./ReviewFactoryPanel";

const mock = vi.hoisted(() => ({
  view: vi.fn(),
  factory: vi.fn(),
  send: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("~/state/myWork", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true),
    denied = Atom.make(false);
  return {
    myWorkEnvironment: {
      factory: mock.factory,
      controlFactory: { permissionAtom: (id: string) => (id === "viewer" ? denied : allowed) },
      revealFactory: { permissionAtom: () => allowed },
    },
  };
});
vi.mock("~/state/query", () => ({
  useEnvironmentQuery: () => ({ data: mock.view(), refresh: mock.refresh }),
}));
vi.mock("~/state/session", () => ({
  useEnvironmentSessionId: () => "owner",
  useEnvironmentScope: (id: string) => id !== "readonly",
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => mock.send }));
vi.mock("~/browser/useOpenLink", () => ({ useOpenLink: () => vi.fn() }));
vi.mock("~/state/environments", () => ({
  useEnvironmentProviders: () =>
    new Map([
      [
        "test",
        [
          { instanceId: "codex", driver: "codex", models: [{ slug: "gpt-next" }] },
          { instanceId: "claudeAgent", driver: "claudeAgent", models: [{ slug: "claude-next" }] },
        ],
      ],
    ]),
}));

function setup(focus = "") {
  const run: ReviewFactoryRun = {
    id: "run-id",
    repo: "demo/payments",
    number: 42,
    title: "Retry outgoing payments",
    head: "abcdef01",
    worker: "Worker 1",
    status: "working",
    stages: { codex: "challenge", claude: "independent complete" },
    started: 10000,
    created: 9000,
    finished: 0,
    heartbeat: 20000,
    deadline: 900000,
    attempt: 1,
    tokens: 124,
    cost: 0.1,
    error: "",
    muted: false,
    paused: false,
    stale: false,
    host: "OPEN",
    mode: "live",
    canRun: false,
    hasReport: false,
    alert: "",
    version: "abc",
    rules: [],
    reverted: false,
    models: "Codex + Claude",
    late: false,
  };
  const board: ReviewFactoryBoard = {
    status: "running",
    at: 25000,
    seq: 15,
    frozen: false,
    feeds: [],
    error: "",
    alerts: 1,
    queued: 0,
    oldest: 0,
    active: 1,
    rows: [
      run,
      {
        ...run,
        id: "done-id",
        number: 43,
        title: "Update worker",
        worker: "Worker 2",
        status: "ready",
        finished: Date.UTC(2026, 11, 14, 17, 0),
        hasReport: true,
        alert: "ready",
      },
    ],
    next: 0,
    lessons: [],
    outcomes: [],
    events: [],
    waiting: [],
    background: null,
    spend: [],
    metrics: {
      reports: 1,
      abstentions: 0,
      late: 0,
      verified: 0,
      decisions: 0,
      misses: 0,
      blockers: 0,
      falseAlarms: 0,
      adjudicated: 0,
      missed: 0,
    },
  };
  mock.factory.mockReset();
  mock.view.mockReset().mockReturnValue(board);
  mock.send.mockReset().mockResolvedValue({
    _tag: "Success",
    value: {
      status: "current",
      report: {
        vote: "approve",
        summary: "<img src='private'> Audit",
        retained: [],
        disputes: [],
        initial: {},
        checks: {},
        drafts: [],
        delta: null,
      },
    },
  });
  return (
    <div className="@container/my-work">
      <ReviewFactoryPanel environmentId={EnvironmentId.make("test")} focus={focus} />
    </div>
  );
}
it("reads the report when its row opens, drops it on close and removes it on access loss", async () => {
  const panel = setup();
  await using screen = await render(panel);
  await expect.element(screen.getByText("challenge", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("independent complete")).toBeVisible();
  await screen.getByRole("button", { name: "Inbox" }).click();
  expect(mock.send).not.toHaveBeenCalled();
  await screen.getByText("Update worker").click();
  await expect.element(screen.getByText(/Audit/)).toBeVisible();
  expect(screen.container.querySelector("img")).toBeNull();
  expect(mock.send).toHaveBeenCalledExactlyOnceWith({
    environmentId: "test",
    input: { id: "done-id" },
  });
  await screen.getByText("Update worker").click();
  await expect.poll(() => screen.container.textContent).not.toContain("Audit");
  mock.send.mockResolvedValueOnce({ _tag: "Success", value: { status: "unavailable" } });
  await screen.getByText("Update worker").click();
  await expect.element(screen.getByText(/verify access or freshness/)).toBeVisible();
  await screen.getByRole("button", { name: "Retry" }).click();
  await expect.element(screen.getByText(/Audit/)).toBeVisible();
  expect(mock.send).toHaveBeenCalledTimes(3);
  mock.view.mockReturnValue(null);
  await screen.rerender(<ReviewFactoryPanel environmentId={EnvironmentId.make("test")} />);
  await expect.element(screen.getByText(/Private service unavailable/)).toBeVisible();
  expect(screen.container.textContent).not.toContain("Audit");
});
it.each([390, 1080])(
  "lists a PR once, appends Inbox arrivals without moving open reports and keeps human reviews out of Queue at %ipx",
  async (width) => {
    const panel = setup();
    const board: ReviewFactoryBoard = mock.view();
    const first = board.rows[1]!;
    const human = {
      ...first,
      id: "human",
      number: 44,
      title: "Check export limits",
      status: "needs human",
      finished: first.finished + 1,
      canRun: true,
    };
    const earlier = { ...first, id: "earlier", status: "failed", alert: "", latest: false };
    const refresh = (rows: ReviewFactoryRun[]) => {
      const active = rows.filter((row) => row.status === "working").length;
      mock.view.mockReturnValue({
        ...board,
        rows,
        active,
        delayedAlerts: active,
        scan: active
          ? { feed: "OPEN", repo: first.repo, number: first.number, checked: 2, total: 5 }
          : null,
        seq: 16,
      });
      return (
        <div className="@container/my-work">
          <ReviewFactoryPanel environmentId={EnvironmentId.make("test")} />
        </div>
      );
    };
    mock.view.mockReturnValue({ ...board, active: 0, rows: [human, first, earlier] });
    await page.viewport(width, 780);
    await using screen = await render(panel);
    const ids = () => Array.from(screen.container.querySelectorAll("details[id]"), (row) => row.id);
    expect(ids()).toEqual(["review-done-id"]);
    await screen.getByRole("button", { name: "Inbox" }).click();
    expect(ids()).toEqual(["review-done-id", "review-human"]);
    await screen.getByText(first.title).click();
    await expect.element(screen.getByText(/Audit/)).toBeVisible();
    const opened = screen.container.querySelector("details[open]")!;
    const top = opened.getBoundingClientRect().top;
    const read = { ...first, alert: "read" };
    const late = {
      ...first,
      id: "late",
      number: 45,
      title: "Delayed alert",
      finished: first.finished - 1,
    };
    const latest = {
      ...first,
      id: "new",
      number: 46,
      title: "New alert",
      finished: first.finished + 2,
    };
    await screen.rerender(refresh([board.rows[0]!, latest, human, late, read]));
    expect(opened.getBoundingClientRect().top).toBe(top);
    await expect.element(screen.getByText(/Some alerts are waiting/)).toBeVisible();
    await expect.element(screen.getByText("payments #42")).toBeVisible();
    expect(screen.container.scrollWidth).toBeLessThanOrEqual(screen.container.clientWidth);
    await screen.rerender(refresh([read, latest, late, human]));
    expect(ids()).toEqual(["review-done-id", "review-human", "review-late", "review-new"]);
    expect(screen.container.querySelector("details[open]")).toBe(opened);
    expect(opened.getBoundingClientRect().top).toBe(top);
    await expect.element(screen.getByText(/Audit/)).toBeVisible();
    expect(mock.send).toHaveBeenCalledTimes(1);
    await screen.rerender(refresh([{ ...late, excluded: true }, human, latest]));
    expect(ids()).toEqual(["review-human", "review-new"]);
    expect(screen.container.textContent).not.toContain("Audit");
    await screen.rerender(refresh([read, human, latest]));
    expect(ids()).toEqual(["review-human", "review-new", "review-done-id"]);
    expect(screen.container.querySelector("details[open]")).toBeNull();
    expect(screen.container.textContent).not.toContain("Audit");
    // A rerun's report takes the place of the PR's earlier report.
    const rerun = { ...human, id: "rerun", finished: human.finished + 5, latestReport: true };
    const replaced = { ...human, alert: "read", latestReport: false };
    await screen.rerender(refresh([read, replaced, rerun, latest]));
    expect(ids()).toEqual(["review-rerun", "review-new", "review-done-id"]);
    await screen.getByText(human.title).click();
    await expect.element(screen.getByText(/Audit/)).toBeVisible();
    mock.send.mockResolvedValueOnce({ _tag: "Success", value: "ok" });
    await screen.getByRole("button", { name: "Rerun" }).click();
    expect(mock.send).toHaveBeenLastCalledWith({
      environmentId: "test",
      input: { action: "rerun", target: rerun.id, version: 16, requestId: expect.any(String) },
    });
    await screen.getByRole("button", { name: "History" }).click();
    expect(ids()).toEqual(["review-done-id", "review-human", "review-rerun", "review-new"]);
    await expect.element(screen.getByText(human.title).first()).toBeVisible();
  },
);

it("hides closed PRs when Inbox opens and drops later ones after Refresh checks Bitbucket", async () => {
  const panel = setup();
  const board: ReviewFactoryBoard = mock.view();
  const open = board.rows[1]!;
  const merged = { ...open, id: "merged", number: 44, alert: "read", host: "MERGED" };
  const closing = { ...open, id: "closing", number: 45, title: "Tune limits", alert: "read" };
  const declined = { ...closing, host: "DECLINED" };
  const show = (rows: ReviewFactoryRun[], at: number) => {
    mock.view.mockReturnValue({ ...board, active: 0, rows, at });
    return (
      <div className="@container/my-work">
        <ReviewFactoryPanel environmentId={EnvironmentId.make("test")} />
      </div>
    );
  };
  mock.view.mockReturnValue({ ...board, active: 0, rows: [open, merged, closing] });
  await using screen = await render(panel);
  const ids = () => Array.from(screen.container.querySelectorAll("details[id]"), (row) => row.id);
  await screen.getByRole("button", { name: "Inbox" }).click();
  expect(ids()).toEqual(["review-done-id", "review-closing"]);
  await screen.rerender(show([open, merged, declined], board.at + 1));
  expect(ids()).toEqual(["review-done-id", "review-closing"]);
  let answer!: (value: unknown) => void;
  mock.send.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  mock.refresh.mockClear();
  await screen.getByRole("button", { name: "Refresh" }).click();
  await expect.element(screen.getByRole("button", { name: "Checking Bitbucket…" })).toBeDisabled();
  expect(mock.send).toHaveBeenLastCalledWith({
    environmentId: "test",
    input: { action: "recheck", target: "", version: 15, requestId: expect.any(String) },
  });
  // A board read during the check may predate its answers.
  await screen.rerender(show([open, merged, declined], board.at + 2));
  answer({ _tag: "Success", value: "ok" });
  await expect.element(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  expect(mock.refresh).toHaveBeenCalledTimes(1);
  expect(ids()).toEqual(["review-done-id", "review-closing"]);
  await screen.rerender(show([open, merged, declined], board.at + 3));
  expect(ids()).toEqual(["review-done-id"]);
  mock.send.mockResolvedValueOnce({ _tag: "Success", value: "unavailable" });
  await screen.getByRole("button", { name: "Refresh" }).click();
  await expect.element(screen.getByText(/Couldn’t check Bitbucket/)).toBeVisible();
});

it("opens the linked revision with its report and sends a versioned pause", async () => {
  await using screen = await render(setup("done-id"));
  await expect.element(screen.getByText(/Audit/)).toBeVisible();
  expect(mock.send).toHaveBeenCalledExactlyOnceWith({
    environmentId: "test",
    input: { id: "done-id" },
  });
  mock.send.mockResolvedValue({ _tag: "Success", value: "ok" });
  await screen.getByRole("button", { name: "Pause", exact: true }).click();
  expect(mock.send).toHaveBeenCalledWith({
    environmentId: "test",
    input: { action: "pause", version: 15, target: "", requestId: expect.any(String) },
  });
});
it("names the PR author on a row and shows how the reviewers answered each open point", async () => {
  const panel = setup("done-id");
  const board: ReviewFactoryBoard = mock.view();
  mock.view.mockReturnValue({
    ...board,
    rows: board.rows.map((row) => ({ ...row, author: "Dana Lee" })),
  });
  const answer = (status: string, vote: string) => ({
    vote,
    reason: vote + " because",
    items: [{ id: "gap-claude-0", status, reason: status + " in guard.go" }],
  });
  const rounds = [{ codex: answer("resolved", "approve"), claude: answer("open", "human") }];
  mock.send.mockResolvedValue({
    _tag: "Success",
    value: {
      status: "current",
      report: {
        vote: "human",
        summary: "No joint decision: a coverage gap stayed open",
        retained: [],
        disputes: [],
        initial: {},
        checks: {},
        drafts: [],
        delta: null,
        discussion: {
          points: [
            {
              id: "gap-claude-0",
              kind: "gap",
              by: "claude",
              text: "Caller not shown",
              outcome: "open",
            },
          ],
          rounds: [...rounds, ...rounds],
        },
      },
    },
  });
  await using screen = await render(panel);
  await expect.element(screen.getByText("Dana Lee").first()).toBeVisible();
  await expect.element(screen.getByText("Discussion · Rounds 2")).toBeVisible();
  await expect.element(screen.getByText("Gap still open")).toBeVisible();
  await expect.element(screen.getByText("Caller not shown")).toBeVisible();
  await expect.element(screen.getByText("codex · resolved · resolved in guard.go")).toBeVisible();
  await expect.element(screen.getByText("claude · open · open in guard.go")).toBeVisible();
  await expect.element(screen.getByText("claude · human · human because")).toBeVisible();
});
it("enables and disables the host only for the owner, keeping missing prerequisites visible", async () => {
  setup();
  const running: ReviewFactoryBoard = { ...mock.view(), mode: "cli" };
  const off = { ...running, status: "disabled", rows: [], active: 0 };
  const panel = () => (
    <div className="@container/my-work">
      <ReviewFactoryPanel environmentId={EnvironmentId.make("test")} />
    </div>
  );
  mock.view.mockReturnValue(off);
  mock.send.mockResolvedValue({ _tag: "Success", value: "setup" });
  await using screen = await render(panel());
  await screen.getByRole("button", { name: "Enable" }).click();
  expect(mock.send).toHaveBeenCalledWith({
    environmentId: "test",
    input: { action: "enable", version: 15, requestId: expect.any(String), target: "" },
  });
  mock.view.mockReturnValue({ ...off, error: "Sign in with Claude using claude auth login." });
  await screen.rerender(panel());
  await expect.element(screen.getByText(/claude auth login/)).toBeVisible();
  mock.view.mockReturnValue({ ...off, switching: true });
  await screen.rerender(panel());
  await expect.element(screen.getByRole("button", { name: "Updating factory…" })).toBeDisabled();
  mock.view.mockReturnValue({ ...running, seq: 16 });
  mock.send.mockResolvedValue({ _tag: "Success", value: "ok" });
  await screen.rerender(panel());
  await screen.getByRole("button", { name: "Disable" }).click();
  expect(mock.send).toHaveBeenLastCalledWith({
    environmentId: "test",
    input: { action: "disable", version: 16, requestId: expect.any(String), target: "" },
  });
  mock.view.mockReturnValue(off);
  await screen.rerender(<ReviewFactoryPanel environmentId={EnvironmentId.make("viewer")} />);
  expect(screen.container.textContent).not.toContain("Enable to check");
  expect(screen.container.querySelector("button")).toBeNull();
});

it("edits the host CLI pair while paused, keeps provider usage visible and respects owner access", async () => {
  const panel = setup();
  const board: ReviewFactoryBoard = {
    ...mock.view(),
    mode: "cli",
    status: "paused",
    active: 0,
    rows: [],
    alerts: 0,
    workerModels: { codex: "gpt-5.6-sol", claude: "claude-sonnet-5-5" },
    spend: [{ name: "live", spent: 72, limit: 0, uncapped: true }],
  };
  mock.view.mockReturnValue(board);
  const view = (id = "test") => (
    <div className="@container/my-work">
      <ReviewFactoryPanel environmentId={EnvironmentId.make(id)} />
    </div>
  );
  await page.viewport(390, 780);
  await using screen = await render(panel);
  await screen.getByRole("button", { name: "Health" }).click();
  await expect.element(screen.getByText(/No daily CLI limit/)).toBeVisible();
  await expect.element(screen.getByText(/72 calls/)).toBeVisible();
  await screen.getByRole("button", { name: "Edit models" }).click();
  const save = screen.getByRole("button", { name: "Save models" });
  await expect.element(save).toBeDisabled();
  const codex = screen.getByLabelText("Codex");
  const claude = screen.getByLabelText("Claude");
  await expect.element(codex).toHaveValue("gpt-5.6-sol");
  await expect.element(claude).toHaveValue("claude-sonnet-5-5");
  expect(screen.container.scrollWidth).toBeLessThanOrEqual(screen.container.clientWidth);
  await page.viewport(1080, 780);
  await codex.click();
  await page.getByRole("option", { name: "gpt-next" }).click();
  await expect.element(codex).toHaveValue("gpt-next");
  await codex.click();
  await expect.element(page.getByRole("option", { name: "gpt-5.6-sol" })).toBeVisible();
  await claude.fill("--bad");
  await expect.element(save).toBeDisabled();
  await claude.fill("claude.custom-1");
  await screen.getByText(/Reviews already in progress/).click();
  mock.send.mockResolvedValueOnce({ _tag: "Success", value: "conflict" });
  await save.click();
  await expect.element(screen.getByText(/Couldn’t save worker models/)).toBeVisible();
  const workerModels = { codex: "gpt-next", claude: "claude.custom-1" };
  mock.send.mockResolvedValueOnce({ _tag: "Success", value: "ok" });
  await save.click();
  expect(mock.send).toHaveBeenLastCalledWith({
    environmentId: "test",
    input: {
      action: "setModels",
      workerModels,
      version: 15,
      requestId: expect.any(String),
      target: "",
    },
  });
  mock.view.mockReturnValue({ ...board, workerModels, seq: 16 });
  await screen.rerender(view());
  await expect.element(screen.getByText("gpt-next + claude.custom-1")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Resume" })).toBeVisible();
  await screen.rerender(view("viewer"));
  expect(screen.container.textContent).not.toContain("Edit models");
  mock.view.mockReturnValue({
    ...board,
    mode: "api",
    spend: [{ name: "live", spent: 4, limit: 10 }],
  });
  await screen.rerender(view());
  expect(screen.container.textContent).not.toMatch(/Edit models|No daily CLI limit/);
  await expect.element(screen.getByText(/\$4.00 \/ \$10/)).toBeVisible();
});

it("opens the shared exclusion settings while paused and keeps matching reports only in History", async () => {
  const panel = setup();
  const board: ReviewFactoryBoard = mock.view();
  const report = board.rows[1]!;
  mock.view.mockReturnValue({
    ...board,
    mode: "cli",
    status: "paused",
    active: 0,
    alerts: 0,
    rows: [{ ...report, excluded: true, alert: "read" }],
    exclusionRuleCount: 2,
    exclusions: [{ repo: report.repo, number: report.number, rule: "author:renovate" }],
  });
  await page.viewport(390, 780);
  await using screen = await render(panel, { router: "/my-work#factory" });
  await screen.getByText(/Excluded PRs/).click();
  await expect.element(screen.getByText("author:renovate")).toBeVisible();
  await expect.element(screen.getByText("demo/payments #43")).toBeVisible();
  expect(screen.container.scrollWidth).toBeLessThanOrEqual(screen.container.clientWidth);
  expect(screen.container.textContent).not.toContain(report.title);
  await screen.getByRole("button", { name: "Inbox" }).click();
  expect(screen.container.textContent).not.toContain(report.title);
  await page.viewport(1080, 780);
  await screen.getByRole("button", { name: "History" }).click();
  await screen.getByText(report.title).click();
  await expect.element(screen.getByText(/Audit/)).toBeVisible();
  expect(screen.container.textContent).not.toMatch(/Rerun|Mute/);
  await screen.getByRole("button", { name: "Edit rules" }).click();
  expect(screen.router?.state.location).toMatchObject({
    pathname: "/settings/source-control",
    search: { machine: "test" },
    hash: "my-work-pr-exclusions",
  });
  expect(mock.send).toHaveBeenCalledExactlyOnceWith({
    environmentId: "test",
    input: { id: report.id },
  });
  for (const id of ["viewer", "readonly"]) {
    await screen.rerender(<ReviewFactoryPanel environmentId={EnvironmentId.make(id)} />);
    expect(screen.container.textContent).not.toContain("Edit rules");
  }
});

it("shows the requested current factory report on arrival and forgets it on a PR or revision change", async () => {
  setup();
  const board: ReviewFactoryBoard = { ...mock.view(), recommendation: "done-id" };
  mock.view.mockReturnValue(board);
  const ref = { workspace: "demo", repo: "payments", number: 43 };
  const pr: MyWorkPullRequest = {
    ...ref,
    draft: false,
    author: null,
    sourceBranch: null,
    destinationBranch: null,
    title: "Update worker",
    description: "",
    url: "",
    commentCount: 0,
    updatedAt: null,
  };
  const detail = (request = pr) => (
    <FactoryRecommendation
      environmentId={EnvironmentId.make("test")}
      pullRequest={request}
      onOpen={vi.fn()}
    />
  );
  await using screen = await render(detail());
  expect(mock.factory).toHaveBeenCalledWith("test", 0, "owner", "", ref);
  await expect.element(screen.getByText("Saved review")).toBeVisible();
  await expect.element(screen.getByText("abcdef01")).toBeVisible();
  await expect.element(screen.getByText(/Audit/)).toBeVisible();
  expect(mock.send).toHaveBeenCalledExactlyOnceWith({
    environmentId: "test",
    input: { id: "done-id", pullRequest: ref },
  });
  expect(screen.container.querySelector("img")).toBeNull();
  await screen.getByRole("button", { name: "Hide report" }).click();
  await expect.poll(() => screen.container.textContent).not.toContain("Audit");
  await screen.getByRole("button", { name: "Reveal report" }).click();
  await expect.element(screen.getByText(/Audit/)).toBeVisible();
  for (const [savedCheck, message] of [
    ["unavailable", /Couldn’t verify this PR/],
    ["paused", /Resume Review factory/],
  ] as const) {
    mock.view.mockReturnValue({ ...board, savedCheck, recommendation: null });
    await screen.rerender(detail());
    await expect.element(screen.getByText(message)).toBeVisible();
    expect(screen.container.textContent).not.toMatch(/Audit|Hide report|No review for/);
  }
  mock.view.mockReturnValue(board);
  mock.send.mockResolvedValue({
    _tag: "Success",
    value: { status: "stale", report: { summary: "Stale report" } },
  });
  await screen.rerender(detail({ ...pr, repo: "other" }));
  expect(screen.container.textContent).not.toMatch(/Audit|Hide report/);
  await screen.rerender(detail());
  await expect.element(screen.getByText(/verify access or freshness/)).toBeVisible();
  expect(screen.container.textContent).not.toMatch(/Audit|Stale report/);
  mock.view.mockReturnValue({ ...board, rows: board.rows.map((row) => ({ ...row, stale: true })) });
  await screen.rerender(detail());
  expect(screen.container.textContent).not.toContain("Hide report");
  mock.view.mockReturnValue(board);
  await screen.rerender(detail({ ...pr, draft: true }));
  expect(screen.container.textContent).not.toContain("Hide report");
});
