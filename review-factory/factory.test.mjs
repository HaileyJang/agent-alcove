import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { openStore, hash } from "./store.mjs";
import { CliTimeout, cliChecks, cliInference, cliLabel, cliModels, runCli } from "./cli.mjs";
import { controller } from "./service.mjs";
import { coordinator } from "./coordinator.mjs";
import { activity, bitbucket, ReadError } from "./bitbucket.mjs";
import {
  pair,
  checklistFor,
  readChecklists,
  useChecklists,
  inference,
  rubric,
  shown,
} from "./pair.mjs";
import { grade, suite, disposition } from "./learning.mjs";

const owner = "me",
  repo = "acme/widgets",
  path = "pkg/worker.go",
  models = "fixture-codex + fixture-claude";
const sha = (n) => n.toString(16).padStart(40, "0");
function snapshot(n, unsafe = false) {
  const diff = [
    "diff --git a/pkg/worker.go b/pkg/worker.go",
    "--- a/pkg/worker.go",
    "+++ b/pkg/worker.go",
    "@@ -1 +1 @@",
    "-old()",
    "+" + (unsafe ? "retry()" : "guard()") + " // " + n,
  ].join("\n");
  return {
    repo,
    head: sha(n),
    base: sha(0),
    paths: [path],
    diff,
    files: {},
    digest: hash(diff),
    gap: "",
  };
}
const finding = {
  path,
  line: 1,
  severity: "blocker",
  trigger: "timeout",
  behavior: "retries",
  impact: "duplicate",
  evidence: "retry()",
  category: "recovery",
  fix: "dedupe",
  verify: "test timeout",
};
function model(raises = false) {
  return async (who, stage, system, data) => {
    if (stage === "independent")
      return {
        vote: raises ? "changes" : "approve",
        findings: raises ? [finding] : [],
        coverage: "Reviewed retries",
        gaps: [],
      };
    if (stage === "challenge")
      return {
        checks: data.findings.map((f) => ({ id: f.id, status: "supported", reason: "unguarded" })),
        gaps: [],
      };
    if (stage === "discuss" || stage === "reply" || stage === "settle")
      return {
        items: data.open.map((p) => ({
          id: p.id,
          status: p.kind === "gap" ? "resolved" : "supported",
          reason: "traced",
        })),
        vote: raises ? "changes" : "approve",
        reason: "settled",
      };
    if (who === "codex")
      return { vote: raises ? "changes" : "approve", ids: data.requiredIds, summary: "Audit" };
    return { confirm: true, objections: [] };
  };
}
function fixture(t, saved, workerModels) {
  let time = 1800000000000;
  const db = saved ?? openStore(":memory:", NodeCrypto.randomBytes(32), owner);
  if (!saved) t.after(() => db.close());
  const state = {
    n: 1,
    assigned: true,
    exclusions: [],
    authorName: "Renovate Bot",
    author: "author",
    events: [],
    participants: [],
    draft: false,
    host: "OPEN",
    labels: [],
    denied: false,
  };
  const calls = [];
  const host = {
    identity: async () => {},
    discover: async (feed) =>
      feed === state.host
        ? [
            { repo, number: 7 },
            { repo, number: 7 },
          ]
        : [],
    detail: async () => {
      if (state.denied) throw new ReadError("Access unavailable");
      return {
        repo,
        number: 7,
        key: "uuid#7",
        head: sha(state.n),
        version: "v" + state.n,
        assigned: state.assigned,
        author: state.author,
        authorName: state.authorName,
        sourceBranch: "deps/widget",
        title: "Review me",
        description: "immutable",
        state: state.host,
        participants: state.participants,
        draft: state.draft,
      };
    },
    history: async () => state.events,
    snapshot: async () => snapshot(state.n, state.n % 2 === 1),
  };
  const infer = async (who, system, data, signal, reserve) => {
    calls.push({ who, system, data });
    const cost = workerModels ? 1 : 0.05;
    const spent = reserve(workerModels ? 1 : 0.1);
    spent(cost);
    const raises =
      system.includes("Trace this transition explicitly") && data.snapshot.diff.includes("retry()");
    const stage = system.includes("Review independently.")
      ? "independent"
      : system.includes("Check every claim")
        ? "challenge"
        : system.includes("have not reached a joint decision")
          ? "discuss"
          : "joint";
    const answer = await model(raises)(who, stage, system, data);
    return { answer, cost, tokens: 100 };
  };
  const args = {
    db,
    host,
    models,
    workerModels,
    unit: workerModels ? "calls" : "usd",
    owner,
    trusted: { [repo]: ["senior"] },
    infer,
    now: () => time,
    labels: () => state.labels,
    readExclusions: () => state.exclusions,
    limits: workerModels
      ? { live: 0, replay: 0, shadow: 0 }
      : { live: 100, replay: 500, shadow: 100 },
  };
  const factory = coordinator(args);
  const advance = (n = 1000) => (time += n);
  const run = async () => {
    await factory.poll(true);
    factory.dispatch();
    await factory.drain();
  };
  return { db, state, host, calls, args, factory, advance, run };
}
const event = (id, kind, n, at) => ({
  id,
  actor: "senior",
  kind,
  commit: n ? sha(n) : null,
  at,
  bot: false,
});
function label(n, role, positive) {
  const s = snapshot(n, positive);
  return {
    group: "retry",
    key: "uuid#" + (n <= 2 ? 7 : n + 10),
    family: "f" + n,
    role,
    positive,
    verified: true,
    corroborated: true,
    head: s.head,
    digest: s.digest,
    path,
    start: 1,
    end: 1,
    category: "recovery",
    evidence: "Independent regression test",
    excerpt: positive ? "retry()" : "guard()",
    snapshot: s,
  };
}
function corpus() {
  return [
    { ...label(1, "source", true), event: "a", fixedHead: sha(2) },
    label(2, "fixed", false),
    label(3, "safe", false),
    label(4, "safe", false),
    label(5, "variant", true),
    ...Array.from({ length: 10 }, (_, i) => label(i + 6, "holdout", i < 4)),
  ];
}
NodeTest.test(
  "two revisions, exact human decision, private delivery, real paired replays, promotion, scope and revert",
  async (t) => {
    const { db, factory: f, state, calls, advance, run } = fixture(t, undefined, cliModels);
    await run();
    await run();
    NodeAssert.equal(db.all("run").length, 1);
    const a = db.all("run")[0];
    NodeAssert.equal(a.vote, "approve");
    NodeAssert.equal(calls.length, 6);
    NodeAssert.equal(calls[0].system, calls[1].system);
    NodeAssert.match(calls[0].system, /Rollout or configuration/);
    NodeAssert.deepEqual(Object.keys(calls[0].data), ["snapshot"]);
    NodeAssert.equal(f.view().alerts, 0);
    await f.delivery(a.id);
    NodeAssert.equal(f.view().alerts, 1);
    NodeAssert.equal(f.view().rows[0].author, "Renovate Bot");
    NodeAssert.equal(JSON.stringify(f.view()).includes("Audit"), false);
    state.events.push(event("a", "changes", 1, advance()));
    state.n = 2;
    await run();
    NodeAssert.equal(f.view().alerts, 0);
    NodeAssert.equal((await f.reveal(a.id)).status, "stale");
    advance(61000);
    await run();
    NodeAssert.equal(db.all("run").length, 2);
    state.events.push(event("b", "approve", 2, advance()));
    state.host = "MERGED";
    state.labels = corpus();
    await run();
    NodeAssert.deepEqual(
      f.view().outcomes.map((o) => o.outcome),
      ["aligned", "possible miss"],
    );
    NodeAssert.equal(db.all("lesson")[0].status, "waiting");
    for (let i = 0; i < 60; i++) {
      f.backgroundWork();
      await f.drain();
    }
    const l = db.all("lesson")[0];
    NodeAssert.equal(l.status, "active", l.reason);
    NodeAssert.equal(l.rows.length, 60);
    f.tick();
    await f.drain();
    NodeAssert.equal(db.get("lesson", l.id).status, "active");
    NodeAssert.equal(db.all("alert").length, 2);
    NodeAssert.ok(
      calls.every((c) => !JSON.stringify(c.data).includes("Independent regression test")),
    );
    state.n = 3;
    state.host = "OPEN";
    advance();
    await run();
    advance(61000);
    await run();
    const newer = db.all("run").at(-1);
    NodeAssert.equal(newer.bundle[0].id, l.id);
    NodeAssert.equal(newer.vote, "changes");
    f.backgroundWork();
    await f.drain();
    NodeAssert.equal(db.get("report", "shadow:" + newer.id).vote, "approve");
    NodeAssert.ok(f.view().spend.every((s) => s.uncapped && s.spent > 0));
    const cmd = { requestId: "idempotent", action: "revert", target: l.id, version: f.view().seq };
    NodeAssert.equal(f.command(cmd), "ok");
    NodeAssert.equal(f.command(cmd), "ok");
    NodeAssert.equal(f.command({ ...cmd, action: "freeze" }), "conflict");
    NodeAssert.equal(db.get("lesson", l.id).status, "reverted");
    NodeAssert.equal(db.get("run", a.id).vote, "approve");
  },
);
NodeTest.test(
  "a draft, removal, later assignment, moving head and queued delivery cannot surface a stale alert",
  async (t) => {
    const { db, host, factory: f, state, advance, run } = fixture(t);
    state.draft = true;
    await run();
    NodeAssert.equal(db.all("run").length, 0);
    state.draft = false;
    state.assigned = false;
    await run();
    NodeAssert.equal(db.all("run").length, 0);
    state.assigned = true;
    const snapshot = host.snapshot;
    host.snapshot = async () => {
      const s = await snapshot();
      state.n = 2;
      return s;
    };
    await run();
    NodeAssert.equal(db.all("run")[0].status, "superseded");
    host.snapshot = snapshot;
    advance(61000);
    await run();
    const b = db.all("run").at(-1);
    NodeAssert.equal(b.vote, "approve");
    state.n = 1;
    await f.delivery(b.id);
    NodeAssert.equal(f.view().alerts, 0);
    NodeAssert.equal(db.all("run").length, 3);
    state.assigned = false;
    await run();
    NodeAssert.equal(db.all("run").at(-1).status, "cancelled");
    state.assigned = true;
    await run();
    NodeAssert.equal(db.all("run").length, 3);
    state.denied = true;
    NodeAssert.equal((await f.reveal(b.id)).status, "unavailable");
    NodeAssert.equal(f.view().rows.length, 0);
  },
);
NodeTest.test(
  "restart reclaims an expired lease, preserves deadline and recovers the sealed outbox without storing cleartext",
  async (t) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "factory-"));
    t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
    const file = NodePath.join(dir, "test.sqlite"),
      key = NodeCrypto.randomBytes(32);
    let db = openStore(file, key, owner);
    const { args, advance, factory: f } = fixture(t, db);
    await f.poll(true);
    const r = db.all("run")[0],
      deadline = advance() + 900000;
    db.put("run", r.id, {
      ...r,
      status: "working",
      deadline,
      lease: advance(),
      generation: 1,
      attempt: 1,
    });
    db.close();
    advance(91000);
    db = openStore(file, key, owner);
    const next = coordinator({ ...args, db });
    await next.poll(true);
    next.dispatch();
    await next.drain();
    NodeAssert.equal(db.get("run", r.id).deadline, deadline);
    NodeAssert.equal(db.get("run", r.id).attempt, 2);
    db.close();
    db = openStore(file, key, owner);
    const final = coordinator({ ...args, db });
    await final.poll(true);
    await final.delivery(r.id);
    NodeAssert.equal(final.view().alerts, 1);
    NodeAssert.equal(db.all("alert").length, 1);
    const copy = NodePath.join(dir, "backup.sqlite");
    db.backup(copy);
    db.close();
    const recovered = openStore(copy, key, owner);
    NodeAssert.equal(recovered.get("alert", r.id).status, "ready");
    NodeAssert.equal(recovered.get("report", r.id).vote, "approve");
    recovered.close();
    NodeAssert.ok(!NodeFS.readFileSync(file).includes("Review me"));
  },
);
NodeTest.test("incomplete evidence and a failed sign-off abstain", async () => {
  const s = snapshot(1, true);
  NodeAssert.equal((await pair({ ...s, gap: "truncated" }, [], model())).vote, "human");
  const result = await pair(s, [], async (who, stage, ...rest) =>
    who === "claude" && ["confirm", "final"].includes(stage)
      ? { confirm: false, objections: ["Unclear"] }
      : model(true)(who, stage, ...rest),
  );
  NodeAssert.equal(result.vote, "human");
});
function checklistFolder(t, files) {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "alcove-checklists-"));
  for (const [name, text] of Object.entries(files))
    NodeFS.writeFileSync(NodePath.join(dir, name), text);
  t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
NodeTest.test(
  "a checklist reaches only the pull requests its header covers and changes the rules",
  async (t) => {
    const general = rubric;
    t.after(() => useChecklists([]));
    const dir = checklistFolder(t, {
      "billing.md": "---\nrepos: Acme/Widgets\npaths: services/billing/\n---\nCheck the ledger.\n",
      "everywhere.md": "---\r\nrepos: *\r\n---\r\nName the owner.\r\n",
      "other.md": "---\nrepos: acme/gadgets\n---\nCheck the gadget.\n",
      "notes.txt": "Not a checklist.",
    });
    useChecklists(readChecklists(dir));
    NodeAssert.notEqual(rubric, general);
    const text = (paths) => checklistFor({ repo, paths });
    NodeAssert.match(text(["services/billing/post.go"]), /Check the ledger\./);
    NodeAssert.doesNotMatch(text([path]), /Check the ledger\./);
    NodeAssert.match(text([path]), /Name the owner\./);
    NodeAssert.doesNotMatch(text(["services/billing/post.go"]), /gadget|Not a checklist/);
    const prompts = [];
    await pair(snapshot(1), [], (who, stage, system, data) => {
      prompts.push(system);
      return model()(who, stage, system, data);
    });
    NodeAssert.ok(prompts.length > 0);
    for (const prompt of prompts) {
      NodeAssert.match(prompt, /Rollout or configuration/);
      NodeAssert.match(prompt, /Name the owner\./);
      NodeAssert.doesNotMatch(prompt, /Check the ledger\./);
    }
    useChecklists([]);
    NodeAssert.equal(rubric, general);
    NodeAssert.match(text([path]), /Rollout or configuration/);
    NodeAssert.doesNotMatch(text([path]), /Name the owner\./);
    NodeAssert.deepEqual(readChecklists(NodePath.join(dir, "missing")), []);
  },
);
NodeTest.test("a checklist the reviewers cannot use as written is refused by name", (t) => {
  const header = "---\nrepos: acme/widgets\n---\n";
  for (const [text, problem] of [
    ["Check the ledger.\n", /Checklist file billing\.md: start it with a header/],
    ["---\nrepos: widgets\n---\nText.\n", /billing\.md: list each repository/],
    ["---\npaths: services/\n---\nText.\n", /billing\.md: list each repository/],
    ["---\nrepos: acme/widgets\nowner: me\n---\nText.\n", /billing\.md: the header takes only/],
    [header + "\n", /billing\.md: add the checklist text/],
    [header.trimEnd(), /billing\.md: add the checklist text/],
    [
      "---\nrepos: *\npaths: /services/\n---\nText.\n",
      /billing\.md: write paths from the repository root/,
    ],
    [header + "x".repeat(16_000), /billing\.md: keep it under 16000 characters/],
  ])
    NodeAssert.throws(() => readChecklists(checklistFolder(t, { "billing.md": text })), problem);
  NodeAssert.throws(
    () => readChecklists(checklistFolder(t, { "my list.md": header + "Text.\n" })),
    /Use only letters/,
  );
});
NodeTest.test("open points go to a discussion and only a quorum decides", async (t) => {
  const review = async (raises, change) => {
    const calls = [];
    const report = await pair(snapshot(1, true), [], async (who, stage, system, data) => {
      calls.push({ who, stage, data });
      const answer = await model(raises)(who, stage, system, data);
      change(who, stage, answer);
      return answer;
    });
    return { report, calls };
  };
  const talk = (stage) => ["discuss", "reply", "settle"].includes(stage);
  const gap = (who, stage, answer) => {
    if (who === "claude" && stage === "independent") answer.gaps = ["No context"];
  };

  // Both reviewers close the gap with a reason. The decision stands.
  let { report, calls } = await review(true, gap);
  NodeAssert.equal(report.vote, "changes");
  NodeAssert.equal(calls.length, 8);
  NodeAssert.deepEqual(report.discussion.points, [
    { id: "gap-claude-0", kind: "gap", by: "claude", text: "No context", outcome: "closed" },
  ]);
  NodeAssert.equal(report.discussion.rounds[0].codex.items[0].reason, "traced");
  // The stored report keeps the closed gap. The shown report leaves it out.
  NodeAssert.deepEqual(report.initial.claude.gaps, ["No context"]);
  NodeAssert.deepEqual(shown(report).discussion.points, []);
  NodeAssert.deepEqual(shown(report).initial.claude.gaps, []);

  // Claude concedes in the second round, after reading Codex's evidence and reply.
  ({ report, calls } = await review(true, (who, stage, answer) => {
    gap(who, stage, answer);
    if (who === "claude" && stage === "discuss") answer.items[0].status = "open";
  }));
  NodeAssert.equal(report.vote, "changes");
  NodeAssert.equal(calls.length, 10);
  NodeAssert.equal(report.discussion.rounds.length, 2);
  const replies = calls.filter((c) => c.stage === "reply");
  NodeAssert.deepEqual(
    replies.map((c) => c.who),
    ["codex", "claude"],
  );
  NodeAssert.equal(replies[0].data.latest, undefined);
  NodeAssert.equal(replies[1].data.rounds[0].codex.items[0].status, "resolved");
  NodeAssert.equal(replies[1].data.latest.codex.items[0].reason, "traced");
  NodeAssert.equal(replies[1].data.open[0].outcome, undefined);

  // One reviewer keeping the gap open escalates after the third round. The
  // other speaks first in that round, so neither always has the last word.
  ({ report, calls } = await review(true, (who, stage, answer) => {
    gap(who, stage, answer);
    if (who === "claude" && talk(stage)) Object.assign(answer.items[0], { status: "open" });
  }));
  NodeAssert.equal(report.vote, "human");
  NodeAssert.equal(report.summary, "No joint decision: a coverage gap stayed open");
  NodeAssert.equal(calls.length, 10);
  NodeAssert.equal(report.discussion.rounds.length, 3);
  const last = calls.filter((c) => c.stage === "settle");
  NodeAssert.deepEqual(
    last.map((c) => c.who),
    ["claude", "codex"],
  );
  NodeAssert.equal(last[1].data.rounds.length, 2);
  NodeAssert.equal(last[1].data.latest.claude.items[0].status, "open");
  NodeAssert.equal(report.discussion.points[0].outcome, "open");
  NodeAssert.equal(shown(report), report);
  NodeAssert.deepEqual(report.retained, []);

  // A blocker the cross-checks disputed is kept once both support it.
  const dispute = (who, stage, answer) => {
    if (who === "claude" && stage === "independent")
      Object.assign(answer, { vote: "approve", findings: [] });
    if (who === "claude" && stage === "challenge") answer.checks[0].status = "disputed";
  };
  ({ report, calls } = await review(true, dispute));
  NodeAssert.equal(report.vote, "changes");
  NodeAssert.equal(report.discussion.points[0].outcome, "kept");
  NodeAssert.deepEqual(
    report.retained.map((f) => f.id),
    ["codex-0"],
  );
  NodeAssert.deepEqual(report.disputes, []);

  // It is dropped once both withdraw it, and stays disputed if only one does.
  for (const withdraws of [["codex", "claude"], ["claude"]]) {
    const agreed = withdraws.length === 2;
    ({ report, calls } = await review(true, (who, stage, answer) => {
      dispute(who, stage, answer);
      if (talk(stage) && withdraws.includes(who)) {
        answer.items[0].status = "withdrawn";
        answer.vote = "approve";
      }
      if (agreed && stage === "assemble") answer.vote = "approve";
    }));
    NodeAssert.equal(report.vote, agreed ? "approve" : "human");
    NodeAssert.equal(report.discussion.points[0].outcome, agreed ? "dropped" : "disputed");
    NodeAssert.equal(report.disputes.length, agreed ? 0 : 1);
    if (!agreed) NodeAssert.equal(report.summary, "No joint decision: a blocker stayed disputed");
  }

  // An undecided reviewer with nothing open decides in the discussion, or escalates.
  for (const decides of [true, false]) {
    ({ report, calls } = await review(false, (who, stage, answer) => {
      if (who === "claude" && (stage === "independent" || (talk(stage) && !decides)))
        answer.vote = "human";
    }));
    NodeAssert.equal(report.vote, decides ? "approve" : "human");
    NodeAssert.equal(calls.length, decides ? 8 : 10);
    NodeAssert.deepEqual(report.discussion.points, []);
    if (!decides)
      NodeAssert.equal(report.summary, "No joint decision: the reviewers' decisions differ");
  }

  // The worker runs the same rounds and keeps the discussion with the report.
  const { args, db } = fixture(t, undefined, cliModels);
  const f = coordinator({
    ...args,
    infer: async (who, ...rest) => {
      const response = await args.infer(who, ...rest);
      if (who === "claude" && response.answer.coverage) response.answer.gaps = ["No context"];
      return response;
    },
  });
  await f.poll(true);
  f.dispatch();
  await f.drain();
  const [run] = db.all("run");
  NodeAssert.equal(run.status, "ready");
  NodeAssert.equal(run.cost, 8);
  NodeAssert.equal(db.get("report", run.id).discussion.points[0].outcome, "closed");
  const revealed = (await f.reveal(run.id)).report;
  NodeAssert.deepEqual(revealed.discussion.points, []);
  NodeAssert.deepEqual(revealed.initial.claude.gaps, []);
  NodeAssert.equal(revealed.discussion.rounds.length, 1);
});
NodeTest.test(
  "candidate cannot pass with leakage, abstention, flaky results, a false blocker or runaway cost",
  () => {
    const cases = corpus(),
      rule = { repo, path: "pkg/" };
    NodeAssert.equal(suite(cases[0], cases.slice(1, 12), rule), null);
    NodeAssert.equal(
      suite(cases[0], [...cases.slice(0, -1), { ...cases.at(-1), family: "f1" }], rule),
      null,
    );
    const rows = Array.from({ length: 60 }, (_, i) => ({
      outcome: i % 2 && cases[Math.floor(i / 2) % 15].positive ? "block" : "clear",
      duration: 1,
      cost: 1,
    }));
    NodeAssert.equal(grade(cases, rows), "Passed");
    for (const [index, outcome] of [
      [11, "abstain"],
      [5, "block"],
      [41, "clear"],
    ]) {
      const bad = structuredClone(rows);
      bad[index].outcome = outcome;
      NodeAssert.notEqual(grade(cases, bad), "Passed");
    }
    NodeAssert.notEqual(
      grade(
        cases,
        rows.map((r, i) => ({ ...r, cost: i % 2 ? 2 : 1 })),
      ),
      "Passed",
    );
    NodeAssert.equal(
      disposition({ vote: "changes", retained: [{ ...finding, path: "other" }] }, cases[0]),
      "unknown",
    );
  },
);
NodeTest.test(
  "collector expands the personal reviewer feed and only issues same-origin GETs, skipping authors",
  async () => {
    const reads = [],
      queries = [];
    const host = bitbucket({
      owner,
      authorization: "fixture",
      query: async (args) => {
        queries.push(args);
        const hasMore = queries.length === 1;
        const url = "https://bitbucket.org/" + repo + "/pull-requests/";
        const pullRequests = hasMore
          ? [{ id: "graph:old", url: url + "8" }]
          : [
              { id: "graph:abc", url: url + "1" },
              { id: "graph:duplicate", url: url + "1" },
              { id: "999", url: url + "2" },
              { id: "3", url: "https://stash.example.com/" + repo + "/pull-requests/3" },
              { id: "4", url: url + "4/extra" },
              { url: "https://bitbucket.org/-bad/repo/pull-requests/5" },
            ];
        return {
          data: {
            pullRequests,
            page: { returned: pullRequests.length, limit: hasMore ? 250 : 500, hasMore },
            counts: { total: 510, exact: true },
          },
          meta: { hasMore },
        };
      },
      request: async (url, init) => {
        reads.push([url, init.method]);
        if (url.pathname.endsWith("/user")) return Response.json({ account_id: owner });
        if (url.pathname.endsWith("/activity"))
          return Response.json({ values: [], next: "https://other.invalid/2.0/foo" });
        return Response.json({
          author: { account_id: owner },
          reviewers: [{ account_id: owner }],
          participants: [],
          state: "OPEN",
          id: 1,
          source: { commit: { hash: sha(1) } },
          destination: {
            repository: { full_name: repo, uuid: "uuid" },
            commit: { hash: sha(0) },
            branch: { name: "main" },
          },
        });
      },
    });
    await host.identity();
    const refs = await host.discover("OPEN", 0);
    NodeAssert.deepEqual(refs, [
      { repo, number: 1 },
      { repo, number: 2 },
    ]);
    NodeAssert.deepEqual(
      queries,
      ["250", "500"].map((limit) => [
        "--mode",
        "agent",
        "pull-requests",
        "query",
        "--scope",
        "me",
        "--role",
        "reviewer",
        "--state",
        "open",
        "--limit",
        limit,
        "-o",
        "json",
        "--output-summary",
        "none",
      ]),
    );
    NodeAssert.equal((await host.detail(refs[0])).assigned, false);
    await NodeAssert.rejects(host.history(refs[0]));
    NodeAssert.ok(
      reads.every(([url, m]) => url.origin === "https://api.bitbucket.org" && m === "GET"),
    );
    NodeAssert.equal(
      activity([
        {
          approval: { date: "2026-12-01T00:00:00Z", user: { type: "user", account_id: owner } },
          pull_request: { source: { commit: { hash: sha(1) } } },
        },
      ])[0].commit,
      null,
    );
  },
);
NodeTest.test(
  "closed reviewer feeds overlap the last scan and accept short filtered windows",
  async () => {
    const since = Date.parse("2026-12-01T23:30:00Z");
    for (const feed of ["MERGED", "DECLINED"]) {
      const host = bitbucket({
        query: async (args) => {
          NodeAssert.equal(args[args.indexOf("--state") + 1], feed.toLowerCase());
          NodeAssert.equal(
            args[args.indexOf("--updated-since") + 1],
            new Date(since).toISOString(),
          );
          return {
            data: { pullRequests: [], page: { limit: 250, returned: 0, hasMore: null } },
            meta: { hasMore: null },
          };
        },
      });
      NodeAssert.deepEqual(await host.discover(feed, since), []);
    }
  },
);
NodeTest.test("a truncated or failed reviewer query cannot complete a feed", async () => {
  for (const answer of [
    { data: { pullRequests: [], page: { hasMore: true } } },
    { data: { pullRequests: [] }, meta: { hasMore: true } },
    {
      data: {
        pullRequests: [{ url: "https://bitbucket.org/a/b/pull-requests/12" }],
        page: { limit: 1, hasMore: null },
      },
    },
  ]) {
    const limits = [];
    const host = bitbucket({
      query: async (args) => {
        limits.push(args[args.indexOf("--limit") + 1]);
        return answer;
      },
    });
    await NodeAssert.rejects(host.discover("OPEN", 0), /Incomplete reviewer feed/);
    NodeAssert.deepEqual(limits, ["250", "500", "1000"]);
  }
  for (const answer of [
    { error: { message: "failed" }, data: { pullRequests: [] } },
    { data: { pullRequests: [], page: { returned: 4 } } },
    { data: { pullRequests: [] }, meta: { returnedCount: 1 } },
    { data: { pullRequests: [], page: { hasMore: "true" } } },
    { data: { values: [] } },
    null,
  ]) {
    const host = bitbucket({ query: async () => answer });
    await NodeAssert.rejects(host.discover("OPEN", 0), ReadError);
  }
});
NodeTest.test("inference only sends tools-disabled model requests to fixed endpoints", async () => {
  const config = {
    codex: { model: "codex", inputRate: 5, outputRate: 10 },
    claude: { model: "claude", inputRate: 5, outputRate: 10 },
  };
  const call = inference(config, async (url, init) => {
    const body = JSON.parse(init.body);
    NodeAssert.deepEqual(body.tools, []);
    NodeAssert.equal(init.redirect, "error");
    const open = body.model === "codex";
    NodeAssert.equal(new URL(url).hostname, open ? "api.openai.com" : "api.anthropic.com");
    return Response.json({
      model: body.model,
      usage: { input_tokens: 12, output_tokens: 12 },
      status: "completed",
      stop_reason: "end_turn",
      output: [{ content: [{ type: "output_text", text: "{}" }] }],
      content: [{ type: "text", text: "{}" }],
    });
  });
  for (const name of ["codex", "claude"])
    NodeAssert.equal(
      (
        await call(name, "system", {}, new AbortController().signal, (n) => {
          NodeAssert.ok(n < 0.1);
          return () => {};
        })
      ).cost,
      0.00018,
    );
});
NodeTest.test(
  "unverified, withdrawn and revealed votes survive merge without training",
  async (t) => {
    const { factory: f, db, run, state, advance } = fixture(t);
    await run();
    const r = db.all("run")[0];
    await f.reveal(r.id);
    state.events = [
      event("a", "changes", 1, advance()),
      event("b", "approve", null, advance()),
      event("c", "withdraw", 1, advance()),
    ];
    state.host = "MERGED";
    await run();
    NodeAssert.equal(f.view().outcomes.length, 2);
    NodeAssert.equal(f.view().metrics.verified, 0);
    NodeAssert.ok(f.view().outcomes.some((o) => o.quality === "inferred"));
    NodeAssert.equal(db.all("lesson").length, 0);
  },
);
NodeTest.test(
  "human feedback during inference fences the worker, and a cancellation cannot be undone by a stale command",
  async (t) => {
    const { args, state, db, advance } = fixture(t);
    let release, arrive;
    const gate = new Promise((r) => (release = r)),
      entered = new Promise((r) => (arrive = r));
    const f = coordinator({
      ...args,
      infer: async (...input) => {
        arrive();
        await gate;
        return args.infer(...input);
      },
    });
    await f.poll(true);
    f.dispatch();
    await entered;
    const row = f.view().rows[0],
      version = f.view().seq;
    state.participants = [{ actor: owner, at: advance(), kind: "changes" }];
    await f.poll(true);
    release();
    await f.drain();
    NodeAssert.equal(db.get("run", row.id).status, "cancelled");
    NodeAssert.equal(
      f.command({ action: "rerun", requestId: "old", target: row.id, version }),
      "conflict",
    );
    NodeAssert.equal(db.all("alert").length, 0);
  },
);
NodeTest.test(
  "a verified inline objection and a later test lead to a bounded proposal with no supplied source label",
  async (t) => {
    const { args, state, db, host, advance } = fixture(t);
    const original = host.snapshot;
    host.snapshot = async (p) => {
      const s = await original(p);
      if (state.n === 2) {
        s.paths.push("pkg/worker_test.go");
        s.diff +=
          "\ndiff --git a/pkg/worker_test.go b/pkg/worker_test.go\n@@ -0,0 +1 @@\n+testNoDuplicate()";
      }
      return s;
    };
    const f = coordinator({
      ...args,
      infer: async (who, system, ...rest) =>
        system.startsWith("Privately diagnose")
          ? {
              answer: {
                confirmed: true,
                category: "recovery",
                excerpt: "retry()",
                proof: "testNoDuplicate()",
                reason: "New test prevents duplicates",
              },
              cost: 0.01,
            }
          : args.infer(who, system, ...rest),
    });
    const run = async () => {
      await f.poll(true);
      f.dispatch();
      await f.drain();
    };
    await run();
    state.events = [
      { ...event("inline", "comment", 1, advance()), path, line: 1, text: "Retry executes twice" },
      event("a", "changes", 1, advance()),
    ];
    state.n = 2;
    await run();
    advance(61000);
    await run();
    state.host = "MERGED";
    await run();
    f.backgroundWork();
    await f.drain();
    NodeAssert.equal(db.all("lesson")[0].status, "waiting");
    NodeAssert.ok(!db.all("lesson")[0].text.includes("Retry executes twice"));
  },
);
NodeTest.test(
  "a verified shadow-only catch quarantines the faulty release and keeps the report",
  async (t) => {
    const { factory: f, run, db, state, advance } = fixture(t);
    const { lessonText } = await import("./pair.mjs");
    db.put("lesson", "bad", {
      id: "bad",
      models,
      rubric,
      repo,
      path: "pkg/",
      key: "unrelated",
      at: 1,
      status: "active",
      parent: [],
      text: lessonText("cost", "false"),
      mode: "false",
      category: "cost",
      faults: [],
      monitor: [],
      rows: [],
    });
    await run();
    const r = db.all("run")[0];
    NodeAssert.deepEqual(
      r.bundle.map((x) => x.id),
      ["bad"],
    );
    NodeAssert.equal(r.vote, "approve");
    db.put("report", "shadow:" + r.id, { vote: "changes", retained: [finding] });
    state.labels = corpus();
    state.events = [event("a", "changes", 1, advance())];
    state.host = "MERGED";
    await run();
    NodeAssert.equal(db.get("lesson", "bad").status, "reverted");
    NodeAssert.equal(db.get("report", r.id).vote, "approve");
    NodeAssert.equal(f.view().rows[0].reverted, true);
  },
);
NodeTest.test(
  "private bridge denies another environment member and gives the owner a verdict-free queue",
  async (t) => {
    const { bridge } = await import("./service.mjs");
    const { request } = await import("node:http");
    const { once } = await import("node:events");
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "rf-"));
    const socketPath = NodePath.join(dir, "control.sock");
    const { factory: f, run, db, advance, host, calls } = fixture(t);
    await run();
    advance(250000);
    const details = t.mock.method(host, "detail");
    const r = db.all("run")[0];
    const server = bridge(f, ["owner"]);
    t.after(async () => {
      await new Promise((resolve) => server.close(resolve));
      NodeFS.rmSync(dir, { recursive: true, force: true });
    });
    server.listen(socketPath);
    await once(server, "listening");
    const send = (session, op, fields = {}) =>
      new Promise((resolve, reject) => {
        const req = request({ socketPath, path: "/factory", method: "POST" }, (res) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => resolve(JSON.parse(body)));
        });
        req.on("error", reject);
        req.end(
          JSON.stringify({
            session,
            op,
            input: { id: r.id, cursor: 0, subject: "desktop-bootstrap", ...fields },
          }),
        );
      });
    for (const op of ["view", "command", "reveal"]) NodeAssert.equal(await send("guest", op), null);
    NodeAssert.equal(
      await send("guest", "command", {
        action: "enable",
        version: f.view().seq,
        target: "",
        requestId: "try",
      }),
      null,
    );
    NodeAssert.ok(!db.get("run", r.id).revealed);
    NodeAssert.equal(await send("guest", "view", { pullRequest: reviewRef }), null);
    NodeAssert.equal(details.mock.callCount(), 0);
    const board = await send("owner", "view", { pullRequest: reviewRef });
    NodeAssert.equal(board.recommendation, r.id);
    NodeAssert.equal(details.mock.callCount(), 1);
    NodeAssert.equal(calls.length, 6);
    NodeAssert.equal(board.rows.length, 1);
    NodeAssert.ok(!("vote" in board.rows[0]));
    NodeAssert.equal((await send("owner", "reveal")).report.vote, "approve");
  },
);
NodeTest.test(
  "historical evidence remains separate and changing a frozen suite prevents release",
  async (t) => {
    const { factory: f, db, state } = fixture(t);
    state.host = "NONE";
    state.labels = corpus();
    state.labels[0].historical = true;
    await f.poll(true);
    for (let i = 0; i < 59; i++) {
      f.backgroundWork();
      await f.drain();
    }
    NodeAssert.equal(db.all("run").length, 0);
    NodeAssert.equal(db.all("lesson")[0].rows.length, 59);
    state.labels.pop();
    f.evidenceChanged();
    f.backgroundWork();
    await f.drain();
    NodeAssert.equal(db.all("lesson")[0].status, "waiting");
    NodeAssert.equal(db.all("lesson")[0].rows.length, 0);
    NodeAssert.equal(db.all("alert").length, 0);
  },
);
NodeTest.test(
  "CLI timeouts reuse valid passes and stop after three attempts with a private partial report",
  async (t) => {
    const { args, db, advance } = fixture(t, undefined, cliModels);
    const slow = cliInference(cliModels, async () =>
      runCli(
        process.execPath,
        ["-e", "process.stdin.resume();setInterval(()=>{},1000)"],
        "",
        undefined,
        25,
      ),
    );
    let successes = 0,
      failures = 0;
    const f = coordinator({
      ...args,
      infer: async (who, ...rest) => {
        if (who === "claude") {
          failures++;
          return slow(who, ...rest);
        }
        successes++;
        return args.infer(who, ...rest);
      },
    });
    await f.poll(true);
    for (let i = 0; i < 3; i++) {
      f.dispatch();
      await f.drain();
      if (i < 2) {
        NodeAssert.equal(f.view().queued, 1);
        NodeAssert.equal(f.view().rows[0].error, "Claude CLI timed out after six minutes");
      }
      advance(20_000);
    }
    const r = db.all("run")[0];
    NodeAssert.equal(failures, 3);
    NodeAssert.equal(successes, 1);
    NodeAssert.equal(r.vote, "human");
    NodeAssert.equal(r.attempt, 3);
    NodeAssert.equal(f.view().queued, 0);
    NodeAssert.match(db.get("report", r.id).summary, /Claude CLI timed out/);
    NodeAssert.equal(db.get("report", r.id).initial.codex.vote, "approve");
    NodeAssert.equal(db.get("report", r.id).initial.claude, undefined);
  },
);

NodeTest.test(
  "a rejected citation alongside a timeout stays terminal across restart until manual Rerun",
  async (t) => {
    const { args, db, advance, calls } = fixture(t, undefined, cliModels);
    const bad = { ...finding, evidence: "private text outside the hunk" };
    const infer = async (who, system, ...rest) => {
      if (who === "codex") throw new CliTimeout(who);
      const response = await args.infer(who, system, ...rest);
      response.answer = { ...response.answer, vote: "changes", findings: [bad] };
      return response;
    };
    const first = coordinator({ ...args, infer });
    await first.poll(true);
    first.dispatch();
    await first.drain();
    const [r] = db.all("run");
    const key = r.id + ":claude:independent";
    NodeAssert.equal(r.status, "needs human");
    NodeAssert.equal(r.cost, 1);
    NodeAssert.match(db.get("report", r.id).summary, /Claude independent rejected.*hunk/);
    NodeAssert.equal(db.get("pass", key), undefined);
    NodeAssert.doesNotMatch(JSON.stringify(first.view()), /private text/);
    first.stop();

    advance(20000);
    const next = coordinator(args);
    await next.poll(true);
    next.dispatch();
    await next.drain();
    await next.delivery(r.id);
    NodeAssert.equal(next.view().queued, 0);
    NodeAssert.equal(next.view().alerts, 1);
    NodeAssert.equal((await next.reveal(r.id)).report.vote, "human");
    NodeAssert.equal(calls.length, 1);
    NodeAssert.equal(
      next.command({ action: "rerun", target: r.id, version: next.view().seq, requestId: "again" }),
      "ok",
    );
    next.dispatch();
    await next.drain();
    const [old, manual] = db.all("run");
    NodeAssert.equal(old.status, "needs human");
    NodeAssert.equal(manual.status, "ready");
    NodeAssert.equal(manual.mode, "manual");
    NodeAssert.equal(db.get("report", manual.id).drafts[0].signoff.confirm, true);
    NodeAssert.equal(calls.length, 7);
    NodeAssert.equal(next.view().spend[0].spent, 7);
  },
);

NodeTest.test(
  "invalid passes at every stage immediately explain the rejection privately without retries",
  async (t) => {
    for (const stage of ["independent", "challenge", "discuss", "assemble", "confirm"]) {
      const { args, db, advance, calls } = fixture(t, undefined, cliModels);
      const target = stage === "assemble" ? "codex" : "claude";
      const f = coordinator({
        ...args,
        infer: async (who, system, ...rest) => {
          const response = await args.infer(who, system, ...rest);
          // Make the original completion order differ from a cached replay.
          if (who === "codex") await Promise.resolve();
          const v = response.answer;
          if (who !== target) return response;
          if (stage === "independent" && v.findings)
            response.answer = { ...v, vote: "changes", findings: [{ ...finding, line: 90 }] };
          if (stage === "challenge" && v.checks) v.checks = [null];
          if (stage === "discuss" && v.coverage) v.gaps = ["No context"];
          if (stage === "discuss" && v.items) v.items = [null];
          if (stage === "assemble" && v.ids) v.ids = ["private text"];
          if (stage === "confirm" && v.confirm) v.confirm = "private text";
          return response;
        },
      });
      await f.poll(true);
      for (let i = 0; i < 2; i++) {
        f.dispatch();
        await f.drain();
        const [r] = db.all("run");
        NodeAssert.equal(r.attempt, 1);
        NodeAssert.equal(r.status, "needs human");
        NodeAssert.equal(db.get("pass", r.id + ":" + target + ":" + stage), undefined);
        const report = db.get("report", r.id);
        const reason = report.summary;
        NodeAssert.match(reason, new RegExp(target + " " + stage, "i"));
        if (stage === "independent") NodeAssert.match(reason, /hunk/);
        NodeAssert.doesNotMatch(JSON.stringify([f.view(), report]), /private text/);
        advance(20000);
        await f.poll(true);
      }
      const expected = { independent: 2, challenge: 4, discuss: 6, assemble: 5, confirm: 6 }[stage];
      NodeAssert.equal(calls.length, expected);
      NodeAssert.equal(f.view().spend[0].spent, expected);
      NodeAssert.equal(db.all("run")[0].cost, expected);
    }
  },
);

NodeTest.test(
  "retrying the final Bitbucket check after a failed model reply never repeats the model calls",
  async (t) => {
    const { args, host, db, state, advance, calls } = fixture(t, undefined, cliModels);
    const detail = host.detail;
    let failRead = false;
    host.detail = async () => {
      if (failRead) throw new ReadError("Bitbucket read failed");
      return detail();
    };
    const first = coordinator({
      ...args,
      infer: async (who, ...rest) => {
        if (who === "claude") {
          failRead = true;
          throw Error("CLI timed out after six minutes");
        }
        return args.infer(who, ...rest);
      },
    });
    await first.poll(true);
    first.dispatch();
    await first.drain();
    const [job] = db.all("run");
    NodeAssert.equal(job.error, "Bitbucket read failed");
    NodeAssert.equal((await first.reveal(job.id)).status, "unavailable");
    NodeAssert.equal(first.view().rows.length, 0);
    first.stop();
    failRead = false;
    advance(20_000);
    const next = coordinator(args);
    await next.poll(true);
    next.dispatch();
    await next.drain();
    NodeAssert.equal(calls.length, 1);
    NodeAssert.equal(db.get("run", job.id).status, "needs human");
    NodeAssert.equal((await next.reveal(job.id)).report.initial.codex.vote, "approve");
    state.n++;
    await next.poll(true);
    advance(61_000);
    next.dispatch();
    await next.drain();
    NodeAssert.equal(db.all("run").at(-1).status, "ready");
    NodeAssert.equal(calls.length, 7);
  },
);

NodeTest.test(
  "queued CLI timeouts keep their remaining work time across pause, restart and slow discovery",
  async (t) => {
    const { args, db, advance, calls } = fixture(t, undefined, cliModels);
    let rejected = false;
    const first = coordinator({
      ...args,
      infer: async (who, ...rest) => {
        if (who === "codex" && !rejected) {
          rejected = true;
          advance(60_000);
          throw new CliTimeout(who);
        }
        return args.infer(who, ...rest);
      },
    });
    const control = (f, action) =>
      NodeAssert.equal(
        f.command({ action, target: "", requestId: action, version: f.view().seq }),
        "ok",
      );
    await first.poll(true);
    first.dispatch();
    await first.drain();
    const [job] = db.all("run");
    NodeAssert.equal(job.status, "queued");
    // An upgraded worker may have both a corrected pass and an older rejection.
    const { digest } = db.get("pass", job.id + ":claude:independent");
    db.put("run", job.id, {
      ...job,
      rejected: { claude: { digest, problem: "invalid vote" } },
    });
    control(first, "pause");
    advance(30 * 60_000);
    first.dispatch();
    NodeAssert.equal(db.get("run", job.id).status, "queued");
    first.stop();
    const next = coordinator(args);
    control(next, "resume");
    advance(30 * 60_000);
    next.dispatch();
    NodeAssert.equal(calls.length, 1);
    await next.poll(true);
    next.dispatch();
    await next.drain();
    const run = db.get("run", job.id);
    NodeAssert.equal(run.deadline - args.now(), 24 * 60_000);
    NodeAssert.equal(run.attempt, 2);
    NodeAssert.equal(run.status, "ready");
    NodeAssert.equal(calls.length, 6);
    NodeAssert.equal(
      calls.filter((c) => c.who === "claude" && c.system.includes("Review independently.")).length,
      1,
    );
  },
);

NodeTest.test(
  "an upgrade restarts reviews pinned to the earlier rules under the current ones",
  async (t) => {
    for (const partial of [true, false]) {
      const { factory, db, args, calls, advance } = fixture(t, undefined, cliModels);
      await factory.poll(true);
      const [r] = db.all("run");
      const at = args.now();
      db.put("snapshot", r.id, snapshot(1, true));
      db.put("run", r.id, {
        ...r,
        rubric: hash("earlier rules"),
        started: partial ? at : 0,
        attempt: partial ? 1 : 0,
        deadline: partial ? at + 900000 : 0,
        due: at + 10000,
        tokens: partial ? 10 : 0,
      });
      // A vote cached under the earlier prompts must not count under these.
      if (partial)
        db.put("pass", r.id + ":claude:independent", {
          digest: hash([r.models, "earlier prompt", {}]),
          answer: await model()("claude", "independent"),
        });
      db.set({ paused: true });
      advance(60000);
      const next = coordinator(args);
      next.dispatch();
      advance(3600000);
      next.dispatch();
      NodeAssert.equal(db.get("run", r.id).status, "queued");
      NodeAssert.equal(
        next.command({
          action: "resume",
          requestId: "resume",
          version: next.view().seq,
          target: "",
        }),
        "ok",
      );
      await next.poll(true);
      next.dispatch();
      await next.drain();
      const run = db.get("run", r.id);
      NodeAssert.equal(run.status, "ready");
      NodeAssert.equal(run.rubric, rubric);
      NodeAssert.equal(calls.length, 6);
      NodeAssert.equal(run.deadline - args.now(), 25 * 60_000);
    }
  },
);

NodeTest.test(
  "an exhausted API dollar budget preserves the queue and rechecks assignment before dispatch",
  async (t) => {
    const { args, db, advance, state } = fixture(t);
    const f = coordinator({ ...args, limits: { live: 0, shadow: 0, replay: 0 } });
    await f.poll(true);
    f.dispatch();
    await f.drain();
    NodeAssert.equal(f.view().queued, 1);
    NodeAssert.equal(f.view().rows[0].error, "Daily budget reached");
    NodeAssert.equal(f.view().spend[0].spent, 0);
    state.assigned = false;
    advance(86_400_000);
    f.dispatch();
    await f.drain();
    NodeAssert.equal(db.all("run")[0].status, "cancelled");
    NodeAssert.equal(db.all("alert").length, 0);
  },
);

NodeTest.test(
  "destination-only movement preserves the revision unless its comparison base changes",
  async () => {
    let base = sha(0),
      destination = sha(20),
      draft = false;
    const host = bitbucket({
      owner,
      authorization: "fixture",
      request: async (url, init) => {
        NodeAssert.equal(init.method, "GET");
        if (url.pathname.includes("/merge-base/")) return Response.json({ hash: base });
        return Response.json({
          id: 7,
          author: { account_id: "author" },
          reviewers: [{ account_id: owner }],
          participants: [],
          state: "OPEN",
          draft,
          title: "Reuse base",
          source: { commit: { hash: sha(1) }, branch: { name: "feature" } },
          destination: {
            repository: { full_name: repo, uuid: "uuid" },
            commit: { hash: destination },
            branch: { name: "main" },
          },
        });
      },
    });
    const first = await host.detail({ repo, number: 7 });
    destination = sha(21);
    const second = await host.detail(first);
    NodeAssert.equal(first.version, second.version);
    base = sha(3);
    destination = sha(22);
    draft = true;
    const paused = await host.detail(second);
    draft = false;
    NodeAssert.notEqual((await host.detail(paused)).version, first.version);
  },
);

const reviewRef = { workspace: "Acme", repo: "widgets", number: 7 };
NodeTest.test(
  "a restored report verifies ahead of the backlog and coalesces reads without spending again",
  async (t) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "factory-reuse-"));
    t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
    const file = NodePath.join(dir, "fixture.sqlite"),
      key = NodeCrypto.randomBytes(32);
    const first = openStore(file, key, owner);
    const { factory, run, host, args, calls, advance } = fixture(t, first);
    await run();
    const id = factory.view(0, "", reviewRef).recommendation;
    await factory.delivery(id);
    const spend = factory.view().spend;
    factory.stop();
    first.close();

    const db = openStore(file, key, owner);
    t.after(() => db.close());
    const f = coordinator({ ...args, db });
    const started = Promise.withResolvers(),
      release = Promise.withResolvers();
    const discover = host.discover;
    host.discover = async (...args) => {
      if (args[0] === "OPEN") {
        started.resolve();
        await release.promise;
      }
      return discover(...args);
    };
    const details = t.mock.method(host, "detail");
    const history = t.mock.method(host, "history");
    const snapshots = t.mock.method(host, "snapshot");
    const board = () => f.view(0, "", reviewRef);
    const scan = f.poll(true);
    await started.promise;
    NodeAssert.equal(board().recommendation, null);
    NodeAssert.equal(board().alerts, 0);
    await f.checkSaved({ ...reviewRef, number: 999 });
    NodeAssert.equal(details.mock.callCount(), 0);
    await Promise.all([f.checkSaved(reviewRef), f.checkSaved(reviewRef)]);
    NodeAssert.equal(board().status, "polling");
    NodeAssert.equal(board().recommendation, id);
    NodeAssert.equal(board().rows[0].hasReport, true);
    NodeAssert.equal(JSON.stringify(board()).includes("Audit"), false);
    NodeAssert.equal(db.get("run", id).revealed, undefined);
    await f.checkSaved(reviewRef);
    NodeAssert.equal(details.mock.callCount(), 1);
    NodeAssert.equal(history.mock.callCount(), 0);
    advance(250000);
    NodeAssert.equal((await f.reveal(id, reviewRef)).report.summary, "Audit");
    release.resolve();
    await scan;
    advance(250000);
    NodeAssert.equal(board().recommendation, null);
    await f.checkSaved(reviewRef);
    NodeAssert.equal(board().recommendation, id);
    f.tick();
    await f.drain();
    NodeAssert.equal(board().alerts, 0);
    NodeAssert.deepEqual(board().spend, spend);
    NodeAssert.equal(db.all("run").length, 1);
    NodeAssert.equal(snapshots.mock.callCount(), 0);
    NodeAssert.equal(calls.length, 6);
  },
);

NodeTest.test(
  "saved lookups respect pause, identity, assignment, exclusions and repository access",
  async (t) => {
    const { factory, run, host, args, calls, state, advance } = fixture(t);
    await run();
    const id = factory.view().rows[0].id;
    const f = coordinator(args);
    const board = () => f.view(0, "", reviewRef);
    const command = (action) =>
      f.command({ action, target: "", version: f.view().seq, requestId: action });
    const details = t.mock.method(host, "detail");
    command("pause");
    NodeAssert.equal(await f.checkSaved(reviewRef), "paused");
    NodeAssert.equal(details.mock.callCount(), 0);
    command("resume");
    state.exclusions = ["author:renovate"];
    await f.checkSaved(reviewRef);
    NodeAssert.equal(details.mock.callCount(), 0);
    NodeAssert.equal(board().recommendation, null);
    state.exclusions = [];
    state.denied = true;
    NodeAssert.equal(await f.checkSaved(reviewRef), "unavailable");
    NodeAssert.deepEqual(board().rows, []);
    state.denied = false;
    await f.checkSaved(reviewRef);
    NodeAssert.equal((await f.reveal(id, reviewRef)).status, "current");
    advance(250000);
    state.assigned = false;
    await f.checkSaved(reviewRef);
    NodeAssert.equal(board().recommendation, null);
    NodeAssert.equal((await f.reveal(id, reviewRef)).status, "unavailable");
    state.assigned = true;
    advance(250000);
    await f.checkSaved(reviewRef);
    NodeAssert.equal(board().recommendation, id);
    NodeAssert.equal(board().rows[0].alert, "read");
    state.exclusions = ["author:renovate"];
    await f.checkSaved(reviewRef);
    NodeAssert.equal(board().recommendation, null);
    state.exclusions = [];
    await f.checkSaved(reviewRef);
    NodeAssert.equal(board().recommendation, id);
    advance(250000);
    host.identity = async () => {
      throw Error("account changed");
    };
    NodeAssert.equal(await f.checkSaved(reviewRef), "unavailable");
    NodeAssert.deepEqual(board().rows, []);
    NodeAssert.equal((await f.reveal(id, reviewRef)).status, "unavailable");
    NodeAssert.equal(calls.length, 6);
  },
);

NodeTest.test(
  "a changed review context on the same commit supersedes the saved review once",
  async (t) => {
    const { factory, run, host, args, calls, db, advance } = fixture(t);
    await run();
    const before = factory.view().rows[0];
    const detail = host.detail;
    host.detail = async () => ({
      ...(await detail()),
      version: "changed-context",
      title: "Changed scope",
    });
    const f = coordinator(args);
    await f.checkSaved(reviewRef);
    const board = f.view(0, "", reviewRef);
    NodeAssert.notEqual(board.recommendation, before.id);
    NodeAssert.equal(board.queued, 1);
    NodeAssert.equal((await f.reveal(before.id, reviewRef)).status, "unavailable");
    NodeAssert.equal((await f.reveal(before.id)).status, "stale");
    await f.poll(true);
    advance(61000);
    f.dispatch();
    await f.drain();
    NodeAssert.equal(calls.length, 12);
    NodeAssert.equal(db.all("run").length, 2);
    const id = f.view(0, "", reviewRef).recommendation;
    NodeAssert.equal(
      f.command({ action: "rerun", requestId: "manual", target: id, version: f.view().seq }),
      "ok",
    );
    f.dispatch();
    await f.drain();
    NodeAssert.equal(calls.length, 18);
    NodeAssert.notEqual(f.view(0, "", reviewRef).recommendation, id);
  },
);

NodeTest.test(
  "after restart, reconcile before returning a saved ready alert and suppress it on removal",
  async (t) => {
    const { args, db, factory: f, run, state } = fixture(t);
    await run();
    const r = db.all("run")[0];
    await f.delivery(r.id);
    NodeAssert.equal(f.view().alerts, 1);
    state.assigned = false;
    const restarted = coordinator(args);
    restarted.tick();
    NodeAssert.equal(restarted.view().alerts, 0);
    await restarted.drain();
    NodeAssert.equal(restarted.view().alerts, 0);
    NodeAssert.equal(db.get("alert", r.id).status, "suppressed");
    NodeAssert.equal(restarted.view(0, r.id).rows[0].id, r.id);
  },
);
NodeTest.test(
  "SQLite rejects a second live run for the same revision and permits a manual rerun",
  async (t) => {
    const { db, run } = fixture(t);
    await run();
    const r = db.all("run")[0];
    NodeAssert.throws(
      () => db.put("run", "duplicate", { ...r, id: "duplicate" }),
      /already scheduled/,
    );
    db.put("run", "manual", { ...r, id: "manual", mode: "manual" });
    NodeAssert.equal(db.all("run").length, 2);
  },
);
NodeTest.test(
  "a rerun leaves its PR with one newest run for Queue and one delivered report for Inbox",
  async (t) => {
    const { factory: f, db, run } = fixture(t);
    await run();
    const [first] = db.all("run");
    await f.delivery(first.id);
    const flags = () =>
      Object.fromEntries(f.view().rows.map((r) => [r.id, [r.latest, r.latestReport]]));
    NodeAssert.deepEqual(flags(), { [first.id]: [true, true] });
    NodeAssert.equal(
      f.command({ action: "rerun", requestId: "again", target: first.id, version: f.view().seq }),
      "ok",
    );
    const second = db.all("run").find((r) => r.id !== first.id);
    f.dispatch();
    await f.drain();
    // The earlier report stays in Inbox until the rerun's report reaches the owner.
    NodeAssert.deepEqual(flags(), { [first.id]: [false, true], [second.id]: [true, false] });
    await f.delivery(second.id);
    NodeAssert.deepEqual(flags(), { [first.id]: [false, false], [second.id]: [true, true] });
    NodeAssert.equal(f.view().alerts, 1);
    const send = (action, target) =>
      f.command({ action, requestId: action + target, target, version: f.view().seq });
    NodeAssert.equal(send("rerun", second.id), "ok");
    const third = db.all("run").find((r) => r.id !== first.id && r.id !== second.id);
    NodeAssert.equal(send("cancel", third.id), "ok");
    // A cancelled rerun leaves the finished run in Queue.
    NodeAssert.deepEqual(flags()[second.id], [true, true]);
    NodeAssert.deepEqual(flags()[third.id], [false, false]);
    NodeAssert.equal((await f.reveal(first.id)).status, "current");
    NodeAssert.equal(send("pause", ""), "ok");
    // A held report keeps the last one the owner read in Inbox.
    NodeAssert.deepEqual(flags()[first.id], [false, true]);
    NodeAssert.deepEqual(flags()[second.id], [true, false]);
    NodeAssert.equal(f.view().alerts, 0);
  },
);
NodeTest.test(
  "an Inbox recheck reads only its open PRs now and says when Bitbucket gave no answer",
  async (t) => {
    const { factory: f, db, run, state, host } = fixture(t);
    let reads = 0;
    const detail = host.detail;
    host.detail = async (...args) => {
      reads++;
      return detail(...args);
    };
    const recheck = () => f.command({ action: "recheck", requestId: "", target: "", version: -1 });
    const send = (action) =>
      f.command({ action, requestId: action, target: "", version: f.view().seq });
    await run();
    const [job] = db.all("run");
    const row = () => f.view().rows.find((r) => r.id === job.id);
    reads = 0;
    // No report has reached the owner, so Inbox has nothing to read.
    NodeAssert.equal(await recheck(), "ok");
    NodeAssert.equal(reads, 0);
    await f.delivery(job.id);
    NodeAssert.equal((await f.reveal(job.id)).status, "current");
    reads = 0;
    NodeAssert.equal(send("pause"), "ok");
    NodeAssert.equal(await recheck(), "unavailable");
    NodeAssert.equal(send("resume"), "ok");
    await f.poll(true);
    reads = 0;
    state.denied = true;
    NodeAssert.equal(await recheck(), "unavailable");
    state.denied = false;
    await f.poll(true);
    reads = 0;
    state.host = "MERGED";
    // Requests that overlap share one read of each PR.
    NodeAssert.deepEqual(await Promise.all([recheck(), recheck()]), ["ok", "ok"]);
    NodeAssert.equal(reads, 1);
    NodeAssert.equal(row().host, "MERGED");
    NodeAssert.equal(row().alert, "read");
    // A closed PR needs no further read.
    NodeAssert.equal(await recheck(), "ok");
    NodeAssert.equal(reads, 1);
  },
);
NodeTest.test("an excerpt taken from a different file cannot support a blocker", async () => {
  const s = snapshot(2);
  s.diff += "\ndiff --git a/other.go b/other.go\n@@ -0,0 +1 @@\n+retry()";
  s.paths.push("other.go");
  const report = await pair(s, [], model(true));
  NodeAssert.equal(report.vote, "human");
  NodeAssert.equal(report.summary, "Invalid review evidence");
});
NodeTest.test(
  "an older Inbox alert stays on the first page after Reveal until access is lost",
  async (t) => {
    const { factory, db, run, state } = fixture(t);
    await run();
    const [job] = db.all("run");
    await factory.delivery(job.id);
    for (let i = 1; i <= 50; i++) {
      const id = "manual-" + i;
      db.put("run", id, { ...job, id, seq: job.seq + i, mode: "manual" });
    }
    const alert = () => factory.view().rows.find((row) => row.id === job.id)?.alert;
    NodeAssert.equal(alert(), "ready");
    NodeAssert.equal((await factory.reveal(job.id)).status, "current");
    NodeAssert.equal(alert(), "read");
    NodeAssert.equal(factory.view().alerts, 0);
    NodeAssert.equal(factory.view(factory.view().next).rows.length, 1);
    state.denied = true;
    await factory.poll(true);
    NodeAssert.equal(alert(), undefined);
  },
);

NodeTest.test(
  "a PR recommendation only reveals the current assigned occurrence, even outside the visible page",
  async (t) => {
    const { factory: f, db, run, state, advance } = fixture(t);
    const ref = { workspace: "Acme", repo: "widgets", number: 7 };
    await run();
    const job = db.all("run")[0];
    const board = f.view(job.seq, "", ref);
    NodeAssert.equal(board.recommendation, job.id);
    NodeAssert.deepEqual(
      board.rows.map((r) => r.id),
      [job.id],
    );
    NodeAssert.equal(f.view(0, "", ref).rows.length, 1);
    NodeAssert.equal(f.view(0, "", { ...ref, number: 8 }).recommendation, null);
    NodeAssert.equal(
      (await f.reveal(job.id, { ...ref, workspace: "foreign" })).status,
      "unavailable",
    );
    state.n = 2;
    NodeAssert.equal((await f.reveal(job.id, ref)).status, "unavailable");
    NodeAssert.ok(!db.get("run", job.id).revealed);
    advance(61000);
    await run();
    const id = f.view(0, "", ref).recommendation;
    NodeAssert.notEqual(id, job.id);
    NodeAssert.equal((await f.reveal(id, ref)).report.vote, "approve");
    advance(250000);
    NodeAssert.equal(f.view(0, "", ref).recommendation, null);
    state.assigned = false;
    await f.poll(true);
    NodeAssert.equal(f.view(0, "", ref).recommendation, null);
    NodeAssert.equal((await f.reveal(id, ref)).status, "unavailable");
  },
);

NodeTest.test(
  "shared exclusions skip new and queued reviews, then restore only after a fresh check",
  async (t) => {
    const { factory: f, calls, state, run, host } = fixture(t);
    const history = t.mock.method(host, "history");
    const capture = t.mock.method(host, "snapshot");
    for (const rule of [
      "AUTHOR: renovate",
      "title:review",
      "repo:Acme/",
      "branch:DEPS/",
      "widget",
      "pr:" + repo + "#7",
    ]) {
      state.exclusions = [" ", "author:", " " + rule + " "];
      await run();
      NodeAssert.equal(f.view().exclusionRuleCount, 1);
      NodeAssert.deepEqual(f.view().exclusions, [{ repo, number: 7, rule }]);
      NodeAssert.deepEqual(f.view().rows, []);
    }
    NodeAssert.equal(history.mock.callCount(), 0);
    state.exclusions = ["pr:" + repo + "#70"];
    await f.poll(true);
    const id = f.view().rows[0].id;
    state.exclusions = ["author:bot"];
    f.dispatch();
    await f.drain();
    NodeAssert.equal(f.view().queued, 0);
    NodeAssert.equal(f.view().rows[0].status, "cancelled");
    NodeAssert.equal(f.view().rows[0].canRun, false);
    NodeAssert.equal(
      f.command({ action: "rerun", target: id, requestId: "retry", version: f.view().seq }),
      "conflict",
    );
    state.exclusions = [];
    f.dispatch();
    await f.drain();
    NodeAssert.equal(capture.mock.callCount(), 0);
    NodeAssert.equal(calls.length, 0);
    NodeAssert.equal(f.view().spend[0].spent, 0);
    await run();
    NodeAssert.equal(calls.length, 6);
    NodeAssert.deepEqual(
      f.view().rows.map((r) => r.id),
      [id],
    );
  },
);

NodeTest.test(
  "a bot exclusion leaves other authors eligible and does not advance a failed scan",
  async (t) => {
    const { args, host, calls } = fixture(t);
    const detail = host.detail;
    const readRules = () => {
      if (unavailable) throw Error("Settings unavailable");
      return ["author:renovate"];
    };
    let unavailable = false;
    const f = coordinator({ ...args, readExclusions: readRules });
    host.discover = async (feed) =>
      feed === "OPEN"
        ? [
            { repo, number: 7 },
            { repo, number: 8 },
          ]
        : [];
    host.detail = async (ref) => {
      const pr = await detail();
      if (ref.number === 7) return pr;
      return { ...pr, number: 8, key: "uuid#8", authorName: "Alice" };
    };
    host.history = async () => {
      unavailable = true;
      return [];
    };
    await f.poll(true);
    NodeAssert.match(f.view().error, /My work PR exclusions/);
    NodeAssert.deepEqual(f.view().feeds, []);
    NodeAssert.equal(calls.length, 0);
    unavailable = false;
    host.history = async () => [];
    await f.poll(true);
    f.dispatch();
    await f.drain();
    NodeAssert.deepEqual(
      f.view().exclusions.map((p) => p.number),
      [7],
    );
    NodeAssert.deepEqual(
      f.view().rows.map((r) => [r.number, r.status]),
      [[8, "ready"]],
    );
    NodeAssert.equal(calls.length, 6);
  },
);

NodeTest.test(
  "an exclusion aborts the paired review and rejects late results without corrupting the store",
  async (t) => {
    const { args, state, calls, db } = fixture(t);
    const started = Promise.withResolvers(),
      finish = Promise.withResolvers();
    const f = coordinator({
      ...args,
      infer: async (...input) => {
        const result = await args.infer(...input);
        started.resolve(input[3]);
        await finish.promise;
        return result;
      },
    });
    await f.poll(true);
    f.dispatch();
    const signal = await started.promise;
    state.exclusions = ["author:renovate"];
    f.tick();
    NodeAssert.equal(signal.aborted, true);
    finish.resolve();
    await f.drain();
    NodeAssert.equal(db.healthy(), true);
    NodeAssert.equal(f.view().rows[0].status, "cancelled");
    NodeAssert.equal(f.view().metrics.reports, 0);
    NodeAssert.equal(f.view().alerts, 0);
    NodeAssert.equal(calls.length, 2);
    NodeAssert.equal(f.view().spend[0].spent.toFixed(2), "0.10");
    state.exclusions = [];
    await f.poll(true);
    NodeAssert.equal(f.view().queued, 1);
  },
);

NodeTest.test(
  "excluded reports remain private history, without alerts or current recommendations",
  async (t) => {
    const { factory: f, state, run, calls } = fixture(t);
    const ref = { workspace: "acme", repo: "widgets", number: 7 };
    await run();
    const id = f.view().rows[0].id;
    await f.delivery(id);
    NodeAssert.equal(f.view().alerts, 1);
    state.exclusions = ["title:review"];
    NodeAssert.equal(
      f.command({ action: "rerun", target: id, requestId: "retry", version: f.view().seq }),
      "conflict",
    );
    await run();
    NodeAssert.equal(f.view().alerts, 0);
    NodeAssert.equal(f.view(0, "", ref).recommendation, null);
    NodeAssert.equal((await f.reveal(id, ref)).status, "unavailable");
    NodeAssert.equal(f.view().rows[0].excluded, true);
    NodeAssert.equal((await f.reveal(id)).report.vote, "approve");
    state.n++;
    NodeAssert.equal((await f.reveal(id)).status, "stale");
    state.denied = true;
    await run();
    NodeAssert.deepEqual(f.view().exclusions, []);
    NodeAssert.equal((await f.reveal(id)).status, "unavailable");
    NodeAssert.equal(calls.length, 6);
  },
);

function temporaryService(t, options = {}) {
  const { host, args, calls } = fixture(t);
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "alcove-fixture-"));
  const file = NodePath.join(root, "service.env");
  NodeFS.writeFileSync(file, 'LIVE=no\nOWNER_SESSIONS=["private"]\nBITBUCKET_ACCOUNT_ID=\n', {
    mode: 0o600,
  });
  const key = NodeCrypto.randomBytes(32);
  let service;
  const start = () => {
    service = controller(root, {
      host,
      settingsPath: NodePath.join(root, "settings.json"),
      infer: args.infer,
      checks: async () => ({ owner, problems: [] }),
      keyFor: () => key,
      ...options,
    });
    return service;
  };
  const command = (action) =>
    service.command({
      action,
      target: "",
      requestId: NodeCrypto.randomUUID(),
      version: service.view().seq,
    });
  t.after(async () => {
    await service?.stop();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });
  return { start, command, file, calls };
}
NodeTest.test(
  "the service reloads My work rules while paused and holds work on bad or missing settings across restart",
  async (t) => {
    const { start, command, file, calls } = temporaryService(t);
    const settings = NodePath.join(NodePath.dirname(file), "settings.json");
    const save = (text) => NodeFS.writeFileSync(settings, text);
    save("{}");
    const c = start();
    await command("enable");
    await c.drain();
    NodeAssert.equal(c.view().queued, 1);
    await command("pause");
    save('\uFEFF{ /* shared */ "myWorkPullRequestExcludes": ["author:renovate",], }');
    c.tick();
    NodeAssert.equal(c.view().exclusionRuleCount, 1);
    NodeAssert.equal(c.view().queued, 0);
    await c.stop();
    const restarted = start();
    await restarted.drain();
    NodeAssert.equal(restarted.view().status, "paused");
    NodeAssert.equal(restarted.view().exclusionRuleCount, 1);
    NodeAssert.deepEqual(restarted.view().exclusions, []);
    await command("resume");
    restarted.tick();
    await restarted.drain();
    NodeAssert.equal(restarted.view().exclusions[0].rule, "author:renovate");
    save("{}");
    restarted.tick();
    await restarted.drain();
    NodeAssert.equal(restarted.view().queued, 1);
    for (const invalid of ["{", '{"myWorkPullRequestExcludes":[1]}', null]) {
      if (invalid === null) NodeFS.unlinkSync(settings);
      else save(invalid);
      restarted.tick();
      await restarted.drain();
      NodeAssert.match(restarted.view().error, /My work PR exclusions/);
      NodeAssert.equal(calls.length, 0);
    }
    save("{}");
    restarted.tick();
    await restarted.drain();
    NodeAssert.equal(restarted.view().error, "");
    NodeAssert.equal(calls.length, 6);
  },
);

NodeTest.test(
  "a broken or exposed checklist keeps the factory off and a fixed one is used",
  async (t) => {
    const { start, command, file } = temporaryService(t);
    const general = rubric;
    t.after(() => useChecklists([]));
    const folder = NodePath.join(NodePath.dirname(file), "checklists");
    const list = NodePath.join(folder, "team.md");
    NodeFS.mkdirSync(folder, { mode: 0o700 });
    NodeFS.writeFileSync(list, "Name the owner.\n");
    const c = start();
    NodeAssert.equal(await command("enable"), "setup");
    NodeAssert.match(c.view().error, /^Checklist file team\.md: start it with a header/);
    NodeAssert.equal(c.view().status, "disabled");
    NodeAssert.equal(rubric, general);
    NodeFS.writeFileSync(list, "---\nrepos: *\n---\nName the owner.\n");
    NodeFS.chmodSync(folder, 0o755);
    NodeAssert.equal(await command("enable"), "setup");
    NodeAssert.match(c.view().error, /checklists folder is private/);
    NodeAssert.equal(rubric, general);
    NodeFS.chmodSync(folder, 0o700);
    NodeAssert.equal(await command("enable"), "ok");
    NodeAssert.equal(c.view().error, "");
    NodeAssert.notEqual(rubric, general);
    NodeAssert.match(checklistFor({ repo, paths: [path] }), /Name the owner\./);
  },
);

NodeTest.test(
  "enable starts one poll, pins the account and survives restart, disable persists without dispatch",
  async (t) => {
    const { start, command, file, calls } = temporaryService(t);
    let c = start();
    NodeAssert.equal(c.view().status, "disabled");
    NodeAssert.equal(c.view().mode, "cli");
    const first = command("enable");
    NodeAssert.equal(c.view().switching, true);
    NodeAssert.equal(await command("enable"), "conflict");
    NodeAssert.equal(await first, "ok");
    await c.drain();
    NodeAssert.equal(c.view().queued, 1);
    NodeAssert.ok(c.view().spend.every((s) => s.uncapped && !s.spent));
    NodeAssert.match(NodeFS.readFileSync(file, "utf8"), /^BITBUCKET_ACCOUNT_ID=me$/m);
    NodeAssert.equal(NodeFS.statSync(file).mode & 0o077, 0);
    c.tick();
    await c.drain();
    c.tick();
    await c.drain();
    NodeAssert.equal(calls.length, 6);
    NodeAssert.equal(c.view().alerts, 1);
    NodeAssert.equal(c.view().rows[0].unit, "calls");
    await c.stop();
    c = start();
    await c.drain();
    NodeAssert.deepEqual(c.sessions, ["private"]);
    NodeAssert.equal(c.view().rows.length, 1);
    NodeAssert.equal(await command("disable"), "ok");
    NodeAssert.match(NodeFS.readFileSync(file, "utf8"), /^LIVE=no$/m);
    await c.stop();
    c = start();
    c.tick();
    await c.drain();
    NodeAssert.equal(c.view().status, "disabled");
    NodeAssert.equal(c.view().rows.length, 0);
    NodeAssert.equal(calls.length, 6);
  },
);
NodeTest.test(
  "paused service restarts without polling or dispatch until the owner resumes",
  async (t) => {
    const { start, command, calls } = temporaryService(t);
    const first = start();
    NodeAssert.equal(await command("enable"), "ok");
    await first.drain();
    NodeAssert.equal(first.view().queued, 1);
    NodeAssert.equal(await command("pause"), "ok");
    const feeds = first.view().feeds;
    const queued = first.view().rows[0].id;
    await first.stop();
    const restarted = start();
    await restarted.drain();
    restarted.tick();
    await restarted.drain();
    NodeAssert.equal(restarted.view().status, "paused");
    NodeAssert.deepEqual(restarted.view().feeds, feeds);
    NodeAssert.deepEqual(restarted.view().rows, []);
    NodeAssert.equal(calls.length, 0);
    NodeAssert.equal(await command("resume"), "ok");
    restarted.tick();
    await restarted.drain();
    NodeAssert.equal(restarted.view().rows[0].id, queued);
    NodeAssert.equal(restarted.view().queued, 1);
    restarted.tick();
    await restarted.drain();
    NodeAssert.equal(calls.length, 6);
  },
);
NodeTest.test(
  "missing CLI prerequisites leave the service off, report every issue and allow a retry",
  async (t) => {
    const missing = await cliChecks(
      async (name) => {
        if (name === "codex") throw Object.assign(Error(), { code: "ENOENT" });
        return JSON.stringify({ loggedIn: true, authMethod: "apiKey" });
      },
      async () => {
        throw Error("private output");
      },
    );
    let result = missing;
    const { start, command, file, calls } = temporaryService(t, { checks: async () => result });
    const c = start();
    NodeAssert.equal(await command("enable"), "setup");
    NodeAssert.match(c.view().error, /Install codex.*claude auth login.*twg login/);
    NodeAssert.doesNotMatch(c.view().error, /private output/);
    NodeAssert.equal(c.view().status, "disabled");
    NodeAssert.match(NodeFS.readFileSync(file, "utf8"), /^LIVE=no$/m);
    NodeAssert.equal(calls.length, 0);
    result = await cliChecks(
      async (name, args) =>
        args.includes("--help")
          ? "--ephemeral --ignore-user-config --sandbox read-only --json --safe-mode --no-session-persistence --strict-mcp-config --permission-prompts --tools --no-chrome"
          : name === "codex"
            ? "Logged in using ChatGPT"
            : JSON.stringify({
                loggedIn: true,
                authMethod: "claude.ai",
                apiProvider: "firstParty",
              }),
      async () => owner,
    );
    NodeAssert.equal(await command("enable"), "ok");
    await c.drain();
    await c.stop();
    result = { owner: "other", problems: [] };
    const restarted = start();
    await restarted.drain();
    NodeAssert.match(restarted.view().error, /does not match/);
    NodeAssert.match(NodeFS.readFileSync(file, "utf8"), /^LIVE=no$/m);
  },
);
NodeTest.test(
  "CLI choices persist while paused, apply to queued reviews, and stay pinned mid-review",
  async (t) => {
    const started = Promise.withResolvers(),
      release = Promise.withResolvers();
    const used = [];
    const paths = { codex: "/test/bin/codex", claude: "/test/bin/claude" };
    const { command, start, file } = temporaryService(t, {
      infer: undefined,
      checks: async (runner) => {
        for (const [who, path] of Object.entries(paths))
          NodeAssert.equal(await runner(who, ["--help"]), path);
        return { owner, problems: [] };
      },
      runCli: async (binary, args, input) => {
        if (args.includes("--help")) return binary;
        const who = NodePath.basename(binary);
        NodeAssert.equal(binary, paths[who]);
        used.push([who, args[args.indexOf("--model") + 1]]);
        started.resolve();
        await release.promise;
        const system = who === "codex" ? input : args[args.indexOf("--system-prompt") + 1];
        const stage = system.includes("Review independently.")
          ? "independent"
          : system.includes("Check every claim")
            ? "challenge"
            : "joint";
        const data = JSON.parse(who === "codex" ? input.split("\n").at(-1) : input);
        const text = JSON.stringify(await model()(who, stage, system, data));
        const usage = { input_tokens: 7, output_tokens: 1 };
        return who === "claude"
          ? JSON.stringify({ subtype: "success", result: text, usage })
          : [
              JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }),
              JSON.stringify({ type: "turn.completed", usage }),
            ].join("\n");
      },
    });
    NodeFS.appendFileSync(file, "LIVE_CALLS=1\nREPLAY_CALLS=0\nSHADOW_CALLS=0\n");
    NodeFS.appendFileSync(file, "CODEX_BIN=" + paths.codex + "\nCLAUDE_BIN=" + paths.claude + "\n");
    let c = start();
    const first = { codex: "gpt-fixture.1", claude: "claude-fixture-1" };
    const second = { codex: "custom_2", claude: "sonnet" };
    const save = (workerModels, version = c.view().seq) =>
      c.command({
        action: "setModels",
        version,
        workerModels,
        requestId: NodeCrypto.randomUUID(),
        target: "",
      });
    NodeAssert.deepEqual(c.view().workerModels, cliModels);
    const before = NodeFS.readFileSync(file, "utf8");
    for (const codex of ["", "--help", "model\nLIVE=yes", "a".repeat(101), null])
      NodeAssert.equal(await save({ ...first, codex }), "conflict");
    NodeAssert.equal(NodeFS.readFileSync(file, "utf8"), before);
    NodeAssert.equal(await save(second), "ok");
    NodeAssert.equal(c.view().status, "disabled");
    NodeAssert.equal(await command("enable"), "ok");
    await c.drain();
    const id = c.view().rows[0].id;
    NodeAssert.equal(await command("pause"), "ok");
    const stale = c.view().seq;
    NodeAssert.equal(await save(first), "ok");
    NodeAssert.equal(await save(second, stale), "conflict");
    NodeAssert.equal(c.view().rows[0].models, cliLabel(first));
    NodeAssert.equal(c.view().status, "paused");
    NodeAssert.equal(NodeFS.statSync(file).mode & 0o077, 0);
    await c.stop();
    c = start();
    await c.drain();
    NodeAssert.equal(c.view().status, "paused");
    NodeAssert.deepEqual(c.view().workerModels, first);
    NodeAssert.equal(used.length, 0);
    NodeAssert.equal(await command("resume"), "ok");
    c.tick();
    await c.drain();
    c.tick();
    await started.promise;
    const ack = await save(second);
    release.resolve();
    NodeAssert.equal(ack, "ok");
    await c.drain();
    NodeAssert.equal(c.view().rows[0].models, cliLabel(first));
    NodeAssert.equal(c.view().rows[0].hasReport, true);
    NodeAssert.equal(used.length, 6);
    NodeAssert.ok(used.every(([who, name]) => name === first[who]));
    await c.stop();
    c = start();
    await c.drain();
    NodeAssert.deepEqual(c.view().workerModels, second);
    NodeAssert.equal(c.view(0, "", reviewRef).recommendation, id);
    NodeAssert.equal(used.length, 6);
    NodeAssert.equal(
      await c.command({ action: "rerun", target: id, requestId: "rerun", version: c.view().seq }),
      "ok",
    );
    c.tick();
    await c.drain();
    NodeAssert.equal(used.length, 12);
    NodeAssert.ok(used.slice(6).every(([who, name]) => name === second[who]));
    NodeAssert.equal(c.view().spend[0].spent, 12);
    const board = c.view(0, "", reviewRef);
    NodeAssert.notEqual(board.recommendation, id);
    NodeAssert.equal(
      board.rows.find((r) => r.id === board.recommendation)?.models,
      cliLabel(second),
    );
    NodeAssert.equal(board.rows.find((r) => r.id === id)?.models, cliLabel(first));
  },
);

NodeTest.test(
  "legacy CLI budget holds resume immediately and reuse partial passes on their original models",
  async (t) => {
    for (const partial of [false, true]) {
      const { args, db } = fixture(t);
      const original = cliLabel(cliModels);
      const changed = { codex: "codex-new", claude: "claude-new" };
      const old = coordinator({ ...args, models: original, limits: { live: partial ? 0.1 : 0 } });
      await old.poll(true);
      old.dispatch();
      await old.drain();
      const r = db.all("run")[0];
      NodeAssert.equal(r.error, "Daily budget reached");
      NodeAssert.equal(Boolean(r.tokens), partial);
      old.stop();
      db.put("run", r.id, { ...r, unit: "calls" });
      const date = new Date(args.now()).toISOString().slice(0, 10);
      db.set({
        paused: true,
        spent: { ["cli:live" + date]: 60 },
        replayError: "Evaluation budget reached",
        nextReplay: args.now() + 600000,
      });
      const used = [];
      const f = coordinator({
        ...args,
        workerModels: changed,
        unit: "calls",
        limits: { live: 0, shadow: 0, replay: 0 },
        infer: async (who, system, data, signal, reserve, names) => {
          used.push(names);
          reserve(1)(1);
          return args.infer(who, system, data, signal, () => () => {});
        },
      });
      NodeAssert.equal(db.get("run", r.id).error, "");
      NodeAssert.ok(db.get("snapshot", r.id));
      NodeAssert.equal(db.state().nextReplay, 0);
      NodeAssert.equal(f.view().status, "paused");
      NodeAssert.equal(
        f.command({ action: "resume", requestId: "go", version: f.view().seq, target: "" }),
        "ok",
      );
      await f.poll(true);
      f.dispatch();
      await f.drain();
      NodeAssert.equal(db.get("run", r.id).status, "ready");
      NodeAssert.equal(used.length, partial ? 5 : 6);
      for (const pair of used) NodeAssert.deepEqual(pair, partial ? cliModels : changed);
      NodeAssert.equal(f.view().spend[0].spent, 60 + used.length);
      NodeAssert.equal(db.all("run").length, 1);
    }
  },
);

NodeTest.test("disable aborts a live review before it can seal or spend again", async (t) => {
  const started = Promise.withResolvers();
  const { command, start } = temporaryService(t, {
    infer: async (who, system, data, signal) => {
      started.resolve(signal);
      return new Promise((resolve, reject) =>
        signal.addEventListener("abort", () => reject(Error("aborted")), { once: true }),
      );
    },
  });
  const c = start();
  await command("enable");
  await c.drain();
  c.tick();
  const signal = await started.promise;
  NodeAssert.equal(await command("disable"), "ok");
  NodeAssert.equal(signal.aborted, true);
  NodeAssert.equal(c.view().alerts, 0);
  await command("enable");
  await c.drain();
  NodeAssert.equal(c.view().queued, 1);
});

// Codex exec --json emits these notices even on a successful exit.
const metadataWarning = {
  type: "item.completed",
  item: {
    type: "error",
    message:
      "Model metadata for `fixture` not found. Defaulting to fallback metadata; this can degrade performance and cause issues.",
  },
};
const reconnect = {
  type: "error",
  message:
    "Reconnecting... 1/5 (stream disconnected before completion: stream closed before response.completed)",
};
NodeTest.test("Codex requires a fresh completed answer after a reconnect", async () => {
  const message = (text) => ({ type: "item.completed", item: { type: "agent_message", text } });
  const answer = message('{"vote":"approve"}');
  const complete = { type: "turn.completed", usage: { input_tokens: 12, output_tokens: 5 } };
  const parse = (...events) =>
    cliInference(cliModels, async () => events.map((e) => JSON.stringify(e)).join("\n"))(
      "codex",
      "review",
      {},
      new AbortController().signal,
      () => () => {},
    );
  const result = await parse(
    { type: "thread.started" },
    ...[
      "Configured value for `windows.sandbox` is disallowed by requirements; falling back to required value Some(Elevated).",
      "Ignoring malformed agent role definition: agent role file at /fixture must define a non-empty `name`",
      "Configured value for `approval_policy` is disallowed by requirements; falling back to required value OnRequest.",
      "Code Mode is unavailable because code-mode host is disabled. Code mode will fail closed.",
    ].map((warning) => ({ type: "item.completed", item: { type: "error", message: warning } })),
    metadataWarning,
    { type: "turn.started" },
    {
      type: "item.completed",
      item: {
        type: "error",
        message: "Skill descriptions were shortened to fit the 2% skills context budget.",
      },
    },
    message('{"vote":"changes"}'),
    reconnect,
    reconnect,
    answer,
    complete,
  );
  NodeAssert.deepEqual(result, { answer: { vote: "approve" }, tokens: 17, cost: 1 });
  for (const events of [
    [answer, reconnect, complete],
    [reconnect, answer],
    [reconnect, answer, { type: "turn.failed" }, complete],
    [reconnect, answer, { type: "turn.completed" }],
    [reconnect, message("invalid"), complete],
    [reconnect, message("null"), complete],
    [reconnect, answer, { type: "item.started", item: { type: "agent_message" } }, complete],
    [answer, { type: "turn.started" }, complete],
    [answer, { type: "turn.cancelled" }, complete],
    [answer, { type: "turn.completed", usage: { input_tokens: -1, output_tokens: 5 } }],
    [answer, complete, reconnect],
    [{ type: "error", message: "denied" }, answer, complete],
    [{ type: "item.completed", item: { type: "error", message: "denied" } }, answer, complete],
    [{ type: "turn.started" }, metadataWarning, answer, complete],
    [reconnect, { type: "item.started", item: { type: "command_execution" } }, answer, complete],
  ])
    await NodeAssert.rejects(parse(...events), /Codex/);
});

NodeTest.test(
  "a CLI stream error preserves Claude's vote without leaking output or retrying",
  async (t) => {
    const { args, db, advance } = fixture(t, undefined, cliModels);
    const infer = cliInference(cliModels, async (who) => {
      if (who === "codex") return JSON.stringify({ type: "error", message: "private PR contents" });
      return JSON.stringify({
        subtype: "success",
        usage: { input_tokens: 12, output_tokens: 5 },
        result: JSON.stringify(await model()("claude", "independent")),
      });
    });
    const f = coordinator({ ...args, infer });
    await f.poll(true);
    for (let i = 0; i < 3; i++) {
      f.dispatch();
      await f.drain();
      NodeAssert.equal(f.view().queued, 0);
      NodeAssert.equal(f.view().rows[0].attempt, 1);
      advance(20_000);
      await f.poll(true);
    }
    const r = db.all("run")[0];
    const report = db.get("report", r.id);
    NodeAssert.equal(report.vote, "human");
    NodeAssert.equal(report.initial.claude.vote, "approve");
    NodeAssert.equal(report.initial.codex, undefined);
    NodeAssert.equal(report.summary, "Codex reported a stream error");
    NodeAssert.equal(r.stages.claude, "independent complete");
    NodeAssert.doesNotMatch(JSON.stringify([f.view(), report]), /private PR contents/);
    NodeAssert.equal(f.view().spend[0].spent, 2);
  },
);

NodeTest.test(
  "signed-in CLIs receive inert snapshots on stdin and account for each invocation",
  async () => {
    const usage = { input_tokens: 8, output_tokens: 2 };
    // Reviewers quote tab-indented code and can leave the tab unescaped.
    const answer = { vote: "approve", evidence: '+\tretry("a\\b")\n' };
    const text = JSON.stringify(answer).replace("\\t", "\t").replace("\\n", "\n");
    const signal = new AbortController().signal;
    let calls = 0;
    const reserve = (n) => {
      calls += n;
      return (cost) => NodeAssert.equal(cost, 1);
    };
    const infer = cliInference(cliModels, async (who, args, input, cancellation, timeout) => {
      NodeAssert.equal(cancellation, signal);
      NodeAssert.equal(timeout, 6 * 60_000);
      NodeAssert.match(input, /confidential/);
      NodeAssert.doesNotMatch(args.join(" "), /confidential/);
      if (who === "codex") {
        NodeAssert.equal(args[args.indexOf("--sandbox") + 1], "read-only");
        for (const v of [
          "--ignore-user-config",
          "--ephemeral",
          "features.shell_tool=false",
          "mcp_servers={}",
        ])
          NodeAssert.ok(args.includes(v));
        return [
          JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }),
          JSON.stringify({ type: "turn.completed", usage }),
        ].join("\n");
      }
      NodeAssert.equal(args[args.indexOf("--tools") + 1], "");
      for (const v of ["--safe-mode", "--strict-mcp-config", "--no-session-persistence"])
        NodeAssert.ok(args.includes(v));
      return JSON.stringify({ subtype: "success", usage, result: text, num_turns: 1 });
    });
    for (const who of ["codex", "claude"]) {
      NodeAssert.deepEqual(await infer(who, "review", { diff: "confidential" }, signal, reserve), {
        answer,
        tokens: 10,
        cost: 1,
      });
      const bad = cliInference(cliModels, async () =>
        JSON.stringify(
          who === "codex"
            ? { type: "item.started", item: { type: "command_execution" } }
            : { subtype: "success", result: text, usage, permission_denials: [{}] },
        ),
      );
      await NodeAssert.rejects(bad(who, "review", {}, signal, reserve));
    }
    NodeAssert.equal(calls, 4);
  },
);
NodeTest.test("changed Go files share bounded context before inferred tests", async () => {
  const large = "suite_test.go";
  const code = "worker.go";
  const paths = [large, "one_test.go", "two_test.go", "three_test.go", code, "cleanup.go"];
  const body = Array.from({ length: 3000 }, (_, i) => "// 確認 ".repeat(6) + (i + 1)).join("\n");
  const diff = paths
    .map((p) =>
      [
        "diff --git a/" + p + " b/" + p,
        "--- a/" + p,
        "+++ b/" + p,
        ...(p === large
          ? [
              "@@ -22 +22 @@",
              "-before",
              "+" + body.split("\n")[21],
              "@@ -2890 +2890 @@",
              "-after",
              "+" + body.split("\n")[2889],
            ]
          : ["@@ -1 +1 @@", "-old", "+new"]),
      ].join("\n"),
    )
    .join("\n");
  const stats = paths.map((p) => ({
    new: { path: p },
    lines_added: p === large ? 2 : 1,
    lines_removed: p === large ? 2 : 1,
  }));
  const reads = [];
  const pr = { repo, number: 7, head: sha(1), comparison: hash(diff) };
  const query = async (args) => {
    if (args[4] === "diff") return diff;
    if (args[4] === "diffstat") return stats;
    NodeAssert.equal(args[4], "file");
    const file = args[5];
    reads.push(file);
    return {
      ref: pr.head,
      path: file,
      content: file === large ? body : "new\n" + "a".repeat(5000),
    };
  };
  const host = bitbucket({ owner, useCli: true, query });
  const s = await host.snapshot(pr);
  NodeAssert.equal(s.gap, "");
  NodeAssert.equal(s.diff, diff);
  NodeAssert.deepEqual(reads, [...paths, "worker_test.go", "cleanup_test.go"]);
  NodeAssert.equal(s.files["cleanup.go"].length, 5004);
  NodeAssert.match(s.files[large], /^\[Excerpt/);
  NodeAssert.ok(s.files[large].includes(body.split("\n")[21] + "\n"));
  NodeAssert.ok(s.files[large].includes(body.split("\n")[2889] + "\n"));
  NodeAssert.ok(!s.files[large].includes("確認 1500\n"));
  NodeAssert.ok(Buffer.byteLength(Object.values(s.files).join("")) <= 80_000);
  NodeAssert.equal((await host.snapshot(pr)).digest, s.digest);
  const required = bitbucket({ owner, useCli: true, query, contexts: { [repo]: [large] } });
  await NodeAssert.rejects(required.snapshot(pr), /Incomplete/);
});

NodeTest.test("CLI snapshot uses only TWG read operations and rejects a changed diff", async () => {
  const ref = { repo, number: 7 };
  const operations = [];
  let diff = snapshot(1).diff,
    destination = sha(2),
    title = "Retry",
    assigned = true;
  const host = bitbucket({
    owner,
    useCli: true,
    request: () => NodeAssert.fail(),
    query: async (args) => {
      if (args.includes("whoami")) return { data: { accountId: owner } };
      const op = args[4];
      operations.push(op);
      if (op === "get")
        return {
          id: 7,
          title,
          state: "OPEN",
          reviewers: assigned ? [{ account_id: owner }] : [],
          author: { account_id: "author", display_name: "Renovate Bot" },
          participants: [],
          source: { commit: { hash: sha(1) }, branch: { name: "deps/widget" } },
          destination: {
            commit: { hash: destination },
            branch: { name: "main" },
            repository: { uuid: "uuid", full_name: repo },
          },
        };
      if (op === "diff") return diff;
      if (op === "diffstat") return [{ new: { path }, lines_added: 1, lines_removed: 1 }];
      if (op === "file") return { ref: sha(1), path: args[5], content: "guard()" };
      if (op === "activity") return [];
      throw Error("Unexpected command");
    },
  });
  await host.identity();
  const skipped = await host.detail(
    ref,
    (p) => p.authorName === "Renovate Bot" && p.sourceBranch === "deps/widget",
  );
  NodeAssert.equal(skipped.skippedHead, sha(1));
  NodeAssert.deepEqual(operations.splice(0), ["get"]);
  const pr = await host.detail(ref);
  NodeAssert.equal(pr.assigned, true);
  await host.history(pr);
  const frozen = await host.snapshot(pr);
  NodeAssert.equal(frozen.gap, "");
  NodeAssert.equal(frozen.files[path], "guard()");
  NodeAssert.deepEqual(operations, ["get", "diff", "activity", "diff", "diffstat", "file", "file"]);
  operations.length = 0;
  NodeAssert.equal((await host.detail(pr)).version, pr.version);
  NodeAssert.deepEqual(operations, ["get"]);
  title = "Retry with backoff";
  NodeAssert.notEqual((await host.detail(pr)).version, pr.version);
  title = pr.title;
  destination = sha(3);
  NodeAssert.equal((await host.detail(pr)).version, pr.version);
  diff = snapshot(2).diff;
  NodeAssert.notEqual((await host.detail(pr)).version, pr.version);
  assigned = false;
  const removed = await host.detail(pr);
  assigned = true;
  NodeAssert.notEqual((await host.detail(removed)).version, pr.version);
  await NodeAssert.rejects(host.snapshot(pr), /Incomplete/);
});
NodeTest.test(
  "shutdown keeps the original worker deadline and a partially delivered alert",
  async (t) => {
    const { db, factory: f, args, host } = fixture(t);
    await f.poll(true);
    f.dispatch();
    const job = db.all("run")[0];
    f.stop();
    await f.drain();
    NodeAssert.equal(db.get("run", job.id).deadline, job.deadline);
    NodeAssert.equal(db.get("run", job.id).attempt, 1);
    const next = coordinator(args);
    await next.poll(true);
    next.dispatch();
    await next.drain();
    NodeAssert.equal(db.get("run", job.id).deadline, job.deadline);
    const reading = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const detail = host.detail;
    host.detail = async () => {
      reading.resolve();
      await resume.promise;
      return detail();
    };
    const delivering = next.delivery(job.id);
    await reading.promise;
    next.stop();
    resume.resolve();
    await delivering;
    NodeAssert.equal(db.get("alert", job.id).status, "pending");
  },
);
NodeTest.test(
  "missing settings block startup and a damaged file cannot keep the worker running after Disable",
  async (t) => {
    const { start, file, command, calls } = temporaryService(t);
    const path = file + ".saved";
    NodeFS.renameSync(file, path);
    const c = start();
    NodeAssert.match(c.view().error, /service.env/);
    NodeAssert.deepEqual(c.sessions, []);
    NodeFS.renameSync(path, file);
    NodeAssert.equal(await command("enable"), "ok");
    await c.drain();
    NodeFS.appendFileSync(file, "MODE=invalid\n");
    NodeAssert.equal(await command("disable"), "setup");
    c.tick();
    NodeAssert.equal(c.view().status, "disabled");
    NodeAssert.match(c.view().error, /Could not save/);
    NodeAssert.equal(calls.length, 0);
  },
);
