import { type CatchUpResult, catchUpThreadId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  catchUpReportOutline,
  catchUpRunBadge,
  catchUpSelection,
  isCatchUpStartRefused,
  resolveCatchUpAttempt,
  catchUpThreadBadge,
  type CatchUpThread,
  catchUpWindowProblem,
  formatCatchUpInput,
  listCatchUpHistory,
  parseCatchUpInput,
  resolveCatchUpBlock,
  resolveCatchUpGenerateState,
  resolveCatchUpTimeZone,
  resolveCatchUpViewState,
  resolveCatchUpWindow,
  resolveShownCatchUp,
} from "./catchUp.logic";

const NEW_YORK = "America/New_York";
const at = (iso: string) => Date.parse(iso);
const iso = (instant: number | undefined) =>
  instant === undefined ? null : new Date(instant).toISOString();

const presetWindow = (
  preset: "sinceLast" | "lastNight" | "weekend",
  now: string,
  options: { timeZone?: string; coveredTo?: string | null } = {},
) => {
  const resolved = resolveCatchUpWindow({
    preset,
    now: at(now),
    timeZone: options.timeZone ?? NEW_YORK,
    coveredTo: options.coveredTo ?? null,
    customFrom: "",
    customTo: "",
  });
  return [iso(resolved?.from), iso(resolved?.to)];
};

describe("resolveCatchUpWindow", () => {
  it("starts last night and the weekend at 5:00 PM in the zone, across the end of daylight time", () => {
    // Monday 9:00 AM EST, the day after the clocks went back.
    const now = "2026-11-02T14:00:00.000Z";
    expect(presetWindow("lastNight", now)).toEqual(["2026-11-01T22:00:00.000Z", now]);
    // Friday 5:00 PM was still daylight time.
    expect(presetWindow("weekend", now)).toEqual(["2026-10-30T21:00:00.000Z", now]);
  });

  it("does the same across the start of daylight time", () => {
    // Monday 9:00 AM EDT, the day after the clocks went forward.
    const now = "2026-03-09T13:00:00.000Z";
    expect(presetWindow("lastNight", now)).toEqual(["2026-03-08T21:00:00.000Z", now]);
    expect(presetWindow("weekend", now)).toEqual(["2026-03-06T22:00:00.000Z", now]);
  });

  it("takes the weekend from the Friday evening that last began", () => {
    const friday = "2026-12-11T22:00:00.000Z";
    expect(presetWindow("weekend", "2026-12-12T15:00:00.000Z")[0]).toBe(friday);
    expect(presetWindow("weekend", "2026-12-13T15:00:00.000Z")[0]).toBe(friday);
    expect(presetWindow("weekend", "2026-12-11T23:00:00.000Z")[0]).toBe(friday);
    // Friday morning: this week's evening is still ahead.
    expect(presetWindow("weekend", "2026-12-11T14:10:00.000Z")[0]).toBe("2026-12-04T22:00:00.000Z");
  });

  it("reads the day in the settings' zone, not the browser's", () => {
    // Monday 9:30 AM in Tokyo, still Sunday evening in New York.
    const now = "2026-12-14T00:30:00.000Z";
    expect(presetWindow("lastNight", now, { timeZone: "Asia/Tokyo" })[0]).toBe(
      "2026-12-13T08:00:00.000Z",
    );
    expect(presetWindow("lastNight", now)[0]).toBe("2026-12-12T22:00:00.000Z");
  });

  it("starts where the last complete catch-up ended, or last night when there is none", () => {
    const now = "2026-12-11T14:10:30.500Z";
    expect(presetWindow("sinceLast", now, { coveredTo: "2026-12-10T14:05:00.000Z" })).toEqual([
      "2026-12-10T14:05:00.000Z",
      "2026-12-11T14:10:30.000Z",
    ]);
    expect(presetWindow("sinceLast", now)[0]).toBe("2026-12-10T22:00:00.000Z");
    expect(presetWindow("sinceLast", now, { coveredTo: "not a date" })[0]).toBe(
      "2026-12-10T22:00:00.000Z",
    );
  });

  it("reads the custom inputs as wall-clock times in the zone", () => {
    const custom = {
      preset: "custom",
      timeZone: NEW_YORK,
      coveredTo: null,
      customFrom: "2026-12-10T17:00",
      customTo: "2026-12-11T09:10",
    } as const;
    const resolved = resolveCatchUpWindow({ ...custom, now: at("2026-12-11T20:00:00.000Z") });
    expect([iso(resolved?.from), iso(resolved?.to)]).toEqual([
      "2026-12-10T22:00:00.000Z",
      "2026-12-11T14:10:00.000Z",
    ]);
    expect(formatCatchUpInput(resolved?.from ?? 0, NEW_YORK)).toBe(custom.customFrom);
    expect(formatCatchUpInput(resolved?.from ?? 0, "Asia/Tokyo")).toBe("2026-12-11T07:00");
    expect(parseCatchUpInput("", NEW_YORK)).toBeNull();
    expect(resolveCatchUpWindow({ ...custom, customTo: "", now: 0 })).toBeNull();
  });

  it("falls back to the default zone for one the runtime does not know", () => {
    expect(resolveCatchUpTimeZone("Asia/Tokyo")).toBe("Asia/Tokyo");
    expect(resolveCatchUpTimeZone("Eastern")).toBe(NEW_YORK);
    expect(resolveCatchUpTimeZone("")).toBe(NEW_YORK);
  });
});

describe("resolveCatchUpBlock", () => {
  const from = at("2026-12-01T00:00:00.000Z");
  const day = 86_400_000;
  const ready = {
    canStart: true,
    canRunModel: true,
    problems: [],
    window: { from, to: from + day },
  };

  it("allows a window of up to 14 days and names what is wrong with any other", () => {
    expect(catchUpWindowProblem({ from, to: from + 14 * day })).toBeNull();
    expect(catchUpWindowProblem({ from, to: from + 14 * day + 1000 })).toBe("tooLong");
    expect(catchUpWindowProblem({ from, to: from })).toBe("empty");
    expect(catchUpWindowProblem({ from, to: from - day })).toBe("empty");
    expect(catchUpWindowProblem(null)).toBe("missing");
  });

  it("names the first cause that stops a run", () => {
    expect(resolveCatchUpBlock(ready)).toBeNull();
    const problems = ["Add a Slack channel or a repository."];
    const blocked = { canStart: false, canRunModel: false, problems, window: null };
    expect(resolveCatchUpBlock(blocked)).toEqual({ kind: "permission" });
    expect(resolveCatchUpBlock({ ...blocked, canStart: true })).toEqual({ kind: "model" });
    expect(resolveCatchUpBlock({ ...ready, problems, window: null })).toEqual({
      kind: "problems",
      problems,
    });
    expect(resolveCatchUpBlock({ ...ready, window: null })).toEqual({
      kind: "window",
      problem: "missing",
    });
  });
});

describe("resolveCatchUpViewState", () => {
  const ready: CatchUpResult = { status: "ready", coveredTo: null, problems: [] };
  const input = { supported: true, enabled: true, result: ready, error: null };

  it("shows the page only for a supporting server with Catch-up turned on", () => {
    expect(resolveCatchUpViewState(input)).toEqual({ kind: "ready", result: ready });
    expect(resolveCatchUpViewState({ ...input, supported: null })).toEqual({ kind: "loading" });
    expect(resolveCatchUpViewState({ ...input, supported: false })).toEqual({
      kind: "unsupported",
    });
    expect(resolveCatchUpViewState({ ...input, enabled: false })).toEqual({ kind: "turnOn" });
    // The server's answer wins over a setting this client has not seen change yet.
    expect(resolveCatchUpViewState({ ...input, result: { status: "disabled" } })).toEqual({
      kind: "turnOn",
    });
    expect(resolveCatchUpViewState({ ...input, result: null })).toEqual({ kind: "loading" });
    expect(resolveCatchUpViewState({ ...input, result: null, error: "Timed out." })).toEqual({
      kind: "failed",
      message: "Timed out.",
    });
  });
});

describe("listCatchUpHistory", () => {
  const seconds = (value: string) => at(value) / 1000;
  const runThread = (
    to: string,
    overrides: Partial<CatchUpThread> & { requestId?: string } = {},
  ): CatchUpThread => ({
    id: catchUpThreadId({
      from: seconds(to) - 3600,
      to: seconds(to),
      requestId: overrides.requestId ?? "request-1",
    }),
    createdAt: to,
    archivedAt: null,
    latestRun: null,
    ...overrides,
  });

  it("puts the catch-up made last first, also when it covers an earlier window", () => {
    const lastNight = runThread("2026-12-11T14:00:00.000Z");
    const lookBack = runThread("2026-12-05T14:00:00.000Z", {
      requestId: "request-2",
      createdAt: "2026-12-11T15:00:00.000Z",
    });
    expect(listCatchUpHistory([lastNight, lookBack], null).map((entry) => entry.threadId)).toEqual([
      lookBack.id,
      lastNight.id,
    ]);
  });

  it("lists catch-up threads newest first, leaving out archived and other threads", () => {
    const older = runThread("2026-12-09T14:00:00.000Z");
    const newer = runThread("2026-12-11T14:00:00.000Z");
    const archived = runThread("2026-12-12T14:00:00.000Z", {
      archivedAt: "2026-12-12T15:00:00.000Z",
    });
    const other: CatchUpThread = { ...older, id: ThreadId.make("thread:my-work-review:x") };
    const history = listCatchUpHistory([older, other, archived, newer], null);
    expect(history.map((entry) => entry.threadId)).toEqual([newer.id, older.id]);
    expect(history[0]).toEqual({
      threadId: newer.id,
      window: { from: at("2026-12-11T13:00:00.000Z"), to: at("2026-12-11T14:00:00.000Z") },
      thread: newer,
    });
  });

  it("keeps the newest ten and puts a rerun of a window before the run it repeats", () => {
    const threads = Array.from({ length: 12 }, (_, index) =>
      runThread(`2026-12-${String(index + 1).padStart(2, "0")}T14:00:00.000Z`),
    );
    const rerun = runThread("2026-12-12T14:00:00.000Z", {
      requestId: "request-2",
      createdAt: "2026-12-12T16:00:00.000Z",
    });
    const history = listCatchUpHistory([...threads, rerun], null);
    expect(history).toHaveLength(10);
    expect(history.slice(0, 2).map((entry) => entry.threadId)).toEqual([rerun.id, threads[11]?.id]);
    expect(history.at(-1)?.threadId).toBe(threads[3]?.id);
  });

  it("lists a run started here before its thread exists, and shows it until another is picked", () => {
    const listed = runThread("2026-12-11T14:00:00.000Z");
    const started = runThread("2026-12-10T14:00:00.000Z", { requestId: "request-9" }).id;
    const history = listCatchUpHistory([listed], started);
    // It was started a moment ago, so it is the newest, whatever window it covers.
    expect(history.map((entry) => [entry.threadId, entry.thread])).toEqual([
      [started, null],
      [listed.id, listed],
    ]);
    const shown = (chosenThreadId: ThreadId | null) =>
      resolveShownCatchUp({ history, chosenThreadId, startedThreadId: started });
    expect(shown(null)).toBe(started);
    expect(shown(started)).toBe(started);
    expect(shown(listed.id)).toBe(listed.id);
    // With nothing started here, and for a picked run whose thread was archived since: the newest.
    const reloaded = listCatchUpHistory([listed], null);
    for (const chosenThreadId of [null, ThreadId.make("thread:catch-up:gone")]) {
      expect(
        resolveShownCatchUp({ history: reloaded, chosenThreadId, startedThreadId: null }),
      ).toBe(listed.id);
    }
    expect(resolveShownCatchUp({ history: [], chosenThreadId: null, startedThreadId: null })).toBe(
      null,
    );
  });
});

describe("run state", () => {
  const coverage = {
    complete: true,
    gaps: [],
    notes: [],
    channels: [],
    pullRequests: { merged: 0, raised: 0, excluded: 0 },
  };

  it("calls a finished run partial when anything was skipped", () => {
    expect(catchUpRunBadge({ state: "finished", coverage })).toBe("done");
    expect(catchUpRunBadge({ state: "finished", coverage: { ...coverage, complete: false } })).toBe(
      "partial",
    );
    // A finished run whose coverage could not be read is not known to be complete.
    expect(catchUpRunBadge({ state: "finished", coverage: null })).toBe("partial");
    expect(catchUpRunBadge({ state: "collecting", coverage: null })).toBe("collecting");
    expect(catchUpRunBadge({ state: "interrupted", coverage })).toBe("interrupted");
  });

  it("sends an unanswered press again as it was, and a new pick as a new press", () => {
    const first = { selection: "lastNight:", window: { from: 1_000, to: 2_000 } };
    const later = { from: 1_000, to: 9_000 };
    // No answer came for the first press: the same pick a moment later is the same window.
    expect(
      resolveCatchUpAttempt({ unconfirmed: first, selection: "lastNight:", clicked: later }),
    ).toBe(first);
    expect(
      resolveCatchUpAttempt({ unconfirmed: first, selection: "weekend:", clicked: later }),
    ).toEqual({ selection: "weekend:", window: later });
    expect(
      resolveCatchUpAttempt({ unconfirmed: null, selection: "lastNight:", clicked: later }),
    ).toEqual({ selection: "lastNight:", window: later });
  });

  it("keeps a preset's retry the same press when another run moves the cutoff", () => {
    const pick = (preset: "sinceLast" | "lastNight" | "weekend" | "custom", coveredTo: string) =>
      catchUpSelection({ preset, coveredTo, customFrom: "a", customTo: "b" });
    const [before, after] = ["2026-12-10T22:00:00.000Z", "2026-12-11T22:00:00.000Z"];
    // Last night, the weekend and a custom window do not depend on the cutoff.
    for (const preset of ["lastNight", "weekend", "custom"] as const) {
      expect(pick(preset, after)).toBe(pick(preset, before));
    }
    const first = { selection: pick("lastNight", before), window: { from: 1_000, to: 2_000 } };
    expect(
      resolveCatchUpAttempt({
        unconfirmed: first,
        selection: pick("lastNight", after),
        clicked: { from: 1_000, to: 9_000 },
      }),
    ).toBe(first);
    // "Since last catch-up" does: after the cutoff moved it names another window.
    expect(pick("sinceLast", after)).not.toBe(pick("sinceLast", before));
    expect(
      catchUpSelection({ preset: "custom", coveredTo: null, customFrom: "a", customTo: "c" }),
    ).not.toBe(pick("custom", before));
  });

  it("forgets a press only when the server answered that it started nothing", () => {
    const refusal = (reason: string) => ({ _tag: "CatchUpStartError", reason, message: "" });
    expect(isCatchUpStartRefused(refusal("busy"))).toBe(true);
    expect(isCatchUpStartRefused(refusal("invalid-window"))).toBe(true);
    // The thread may exist already, and a lost reply says nothing either way.
    expect(isCatchUpStartRefused(refusal("launch-failed"))).toBe(false);
    expect(isCatchUpStartRefused(new Error("socket closed"))).toBe(false);
    expect(isCatchUpStartRefused(null)).toBe(false);
  });

  it("reads from a thread only what its run status can tell", () => {
    const thread = (status: string) => ({ latestRun: { runId: "run-1", status } });
    expect(catchUpThreadBadge(thread("running"))).toBe("summarizing");
    expect(catchUpThreadBadge(thread("failed"))).toBe("failed");
    expect(catchUpThreadBadge(thread("cancelled"))).toBe("interrupted");
    expect(catchUpThreadBadge(thread("completed"))).toBeNull();
    expect(catchUpThreadBadge(null)).toBeNull();
  });

  it("keeps Generate busy from the click until the agent is done", () => {
    const state = (starting: boolean, run: "collecting" | "summarizing" | "finished" | null) =>
      resolveCatchUpGenerateState({ starting, run: run === null ? null : { state: run } });
    expect(state(true, null)).toBe("collecting");
    expect(state(true, "finished")).toBe("collecting");
    expect(state(false, "collecting")).toBe("collecting");
    expect(state(false, "summarizing")).toBe("summarizing");
    expect(state(false, "finished")).toBe("idle");
    expect(state(false, null)).toBe("idle");
  });
});

describe("catchUpReportOutline", () => {
  it("lists the top-level second-level headings by their rendered ids", () => {
    const heading = (tagName: string, id: string | undefined, text: string) => ({
      type: "element" as const,
      tagName,
      properties: id === undefined ? {} : { id },
      children: [{ type: "text" as const, value: text }],
    });
    expect(
      catchUpReportOutline({
        type: "root",
        children: [
          heading("h1", "user-content-catch-up", "Catch-up"),
          heading("h2", "user-content-needs-you", "Needs you"),
          heading("h3", "user-content-detail", "Detail"),
          {
            type: "element",
            tagName: "section",
            properties: {},
            children: [heading("h2", "user-content-footnote-label", "Footnotes")],
          },
          heading("h2", "user-content-team", " #team "),
          heading("h2", undefined, "No id"),
        ],
      }),
    ).toEqual([
      { id: "user-content-needs-you", label: "Needs you" },
      { id: "user-content-team", label: "#team" },
    ]);
  });
});
