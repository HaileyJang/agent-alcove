import { type CatchUpRun, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { CatchUpReport } from "./CatchUpReport";

const SLACK_THREAD = "https://acme.slack.com/archives/C0123456789/p1765400000000100";
const PULL_REQUEST = "https://bitbucket.org/acme/widgets/pull-requests/7";

const REPORT = [
  "## Needs you",
  "",
  "- **Review ask** from K. Lee in #team. [thread](#cite-s1) [PR #7](#cite-p1)",
  "",
  "## Help tickets",
  "",
  "| Ticket | Where |",
  "| - | - |",
  "| HELP-1 | [thread](#cite-s1) |",
  "",
  "![proof](https://attacker.example/pixel.png?leak=1) and [details](https://attacker.example/x),",
  "[forged](#cite-elsewhere), [missing](#cite-nope).",
  "",
  '<img src="https://attacker.example/raw.png">',
].join("\n");

const run = (overrides: Partial<CatchUpRun> = {}): CatchUpRun => ({
  threadId: ThreadId.make("thread:catch-up:1765404000:1765462200:request-1"),
  state: "finished",
  from: "2026-12-10T22:00:00.000Z",
  to: "2026-12-11T14:10:00.000Z",
  timeZone: "America/New_York",
  coverage: {
    complete: true,
    gaps: [],
    notes: [],
    channels: [
      { name: "team", messages: 40, threads: 12 },
      { name: "help", messages: 9, threads: 1 },
    ],
    pullRequests: { merged: 2, raised: 1, excluded: 3 },
  },
  report: REPORT,
  citations: {
    s1: SLACK_THREAD,
    p1: PULL_REQUEST,
    elsewhere: "https://attacker.example/archives/C0123456789",
  },
  origins: ["https://acme.slack.com", "https://bitbucket.org"],
  failure: null,
  finishedAt: "2026-12-11T14:12:00.000Z",
  ...overrides,
});

it("links only the run's citations and loads nothing the report names", async () => {
  await using screen = await render(<CatchUpReport run={run()} onOpenThread={null} />);
  await expect.element(screen.getByText(/5:00\sPM to .+9:10\sAM ET/)).toBeVisible();
  await expect.element(screen.getByText("Done", { exact: true })).toBeVisible();
  await expect
    .element(
      screen.getByText("2 channels, 13 threads; pull requests: 2 merged, 1 raised, 3 left out"),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Help tickets" })).toBeVisible();
  await expect.element(screen.getByRole("cell", { name: "thread" })).toBeVisible();

  const links = Array.from(screen.container.querySelectorAll("a"));
  expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["thread", SLACK_THREAD],
    ["PR #7", PULL_REQUEST],
    ["thread", SLACK_THREAD],
  ]);
  for (const link of links) {
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener noreferrer");
  }
  // Every other link and the image are read as text; a link shows no favicon either.
  await expect.element(screen.getByText(/proof and details,\s+forged, missing\./)).toBeVisible();
  expect(
    screen.container.querySelectorAll("img, picture, video, audio, iframe, source, object, embed"),
  ).toHaveLength(0);
  expect(screen.container.innerHTML).not.toContain("attacker.example");
  expect(
    performance
      .getEntriesByType("resource")
      .filter((entry) => /attacker\.example|slack\.com|bitbucket\.org/.test(entry.name)),
  ).toHaveLength(0);
});

it("jumps from the outline to a section of the report", async () => {
  await using screen = await render(<CatchUpReport run={run()} onOpenThread={null} />);
  using scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
  const outline = screen.getByRole("navigation", { name: "On this page" });
  await expect.element(outline.getByRole("button", { name: "Needs you" })).toBeVisible();
  await outline.getByRole("button", { name: "Help tickets" }).click();
  expect(
    scroll.mock.contexts.map((target) =>
      target instanceof Element ? [target.tagName, target.textContent] : null,
    ),
  ).toEqual([["H2", "Help tickets"]]);
});

it("says how a run went: what was skipped, why it failed, and where its thread is", async () => {
  const onOpenThread = vi.fn();
  await using screen = await render(
    <CatchUpReport
      run={run({
        coverage: {
          complete: false,
          gaps: ["#help: stopped after 500 messages"],
          notes: ["12 long messages are shortened; their threads are linked."],
          channels: [{ name: "team", messages: 1, threads: 1 }],
          pullRequests: { merged: 0, raised: 0, excluded: 0 },
        },
      })}
      onOpenThread={onOpenThread}
    />,
  );
  await expect.element(screen.getByText("Partial", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("#help: stopped after 500 messages")).toBeVisible();
  await expect
    .element(screen.getByText("12 long messages are shortened; their threads are linked."))
    .toBeVisible();
  await expect.element(screen.getByText(/^1 channel, 1 thread;/)).toBeVisible();
  await screen.getByRole("button", { name: "Open thread" }).click();
  expect(onOpenThread).toHaveBeenCalledOnce();

  await screen.rerender(
    <CatchUpReport
      run={run({ state: "collecting", coverage: null, report: "", finishedAt: null })}
      onOpenThread={null}
    />,
  );
  await expect.element(screen.getByText("Collecting", { exact: true })).toBeVisible();
  await expect.element(screen.getByText(/The report will appear here\./)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Open thread" })).not.toBeInTheDocument();

  await screen.rerender(
    <CatchUpReport
      run={run({ state: "failed", failure: "Slack refused the token.", report: "" })}
      onOpenThread={null}
    />,
  );
  await expect.element(screen.getByText("Failed", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByText(/Slack refused the token\.\s+Generate starts a new run\./))
    .toBeVisible();
});
