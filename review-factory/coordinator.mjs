import * as NodeCrypto from "node:crypto";
import { compileMyWorkExclusions } from "../packages/shared/src/myWorkExclusions.ts";
import { hash, day } from "./store.mjs";
import { pair, passProblem, rubric, lessonText, shown } from "./pair.mjs";
import {
  bundleFor,
  investigate,
  evaluation,
  reconcileLessons,
  revert,
  timeline,
} from "./learning.mjs";
import { ReadError } from "./bitbucket.mjs";
import { CliTimeout, cliFailureReason, cliLabel, validCliModels } from "./cli.mjs";

const active = (r) => ["queued", "working"].includes(r.status);
const stages = [
  "independent",
  "challenge",
  "discuss",
  "reply",
  "settle",
  "assemble",
  "revise",
  "confirm",
  "final",
];
const minute = 60000;
// Active worker time for one review, shared by its attempts.
const workTime = 25 * minute;
const canRetry = (job, at) => job.attempt < 3 && job.deadline - at > 10000;
class Stale extends Error {}
class Budget extends Error {}
const blank = () => ({ codex: "waiting", claude: "waiting" });
export function coordinator({
  db,
  host,
  models,
  workerModels,
  owner,
  trusted = {},
  infer,
  limits,
  now = Date.now,
  labels: externalLabels = () => [],
  readExclusions = () => [],
  enabled = true,
  unit = "usd",
}) {
  const { get, put, del, all, commit, state, set, event } = db;
  const labels = () => [
    ...externalLabels(),
    ...all("diagnosis").flatMap((d) => (d.label ? [d.label] : [])),
  ];
  const workers = new Map(),
    observations = new Map(),
    lookups = new Map();
  let stopped = false;
  let scanning = false,
    scan = null,
    validated = false,
    background = null,
    lastRepo = "",
    lastMaintenance = 0;
  // A persisted timestamp alone cannot prove access in this process. A single
  // confirmed PR can be shown before the full startup scan unlocks dispatch.
  let verifiedPrs = new Set();
  function resetValidation() {
    validated = false;
    verifiedPrs = new Set();
  }
  const fresh = (p) => verifiedPrs.has(p.key) && p.access && now() - p.checked <= 4 * minute;
  async function checkIdentity() {
    const session = verifiedPrs;
    try {
      await host.identity();
    } catch (error) {
      if (session === verifiedPrs) resetValidation();
      throw error;
    }
    if (session !== verifiedPrs || stopped) throw new Stale();
    return session;
  }
  const update = (r, patch) => put("run", r.id, { ...r, ...patch });
  function setWorkerModels(names) {
    if (unit !== "calls" || !validCliModels(names)) throw Error("Invalid CLI models");
    workerModels = names;
    models = cliLabel(names);
    commit(() => {
      // Older coordinators could freeze a snapshot before the first call and
      // leave it waiting for midnight. Only completed passes need the old pair.
      for (const r of all("run")) {
        if (r.unit !== "calls" || r.workerModels || !(active(r) || r.status === "cancelled"))
          continue;
        const held = r.status === "queued" && r.error === "Daily budget reached";
        const released = held ? { error: "", due: now(), worker: "", stages: blank() } : {};
        if (r.tokens || (r.started && !held)) {
          // Pre-upgrade runs only stored the pair in the model label.
          const [codex, claude] = r.models.slice("CLI · ".length).split(" + ");
          const original = { codex, claude };
          if (validCliModels(original) && cliLabel(original) === r.models)
            update(r, { ...released, workerModels: original });
        } else if (held || r.models !== models) {
          const snapshot = get("snapshot", r.id);
          const bundle = snapshot ? bundleFor(db, snapshot, models) : [];
          update(r, { ...released, started: 0, models, bundle });
        }
      }
      if (state().replayError === "Evaluation budget reached")
        set({ replayError: "", nextReplay: 0 });
    });
  }
  if (workerModels) setWorkerModels(workerModels);
  const allowed = (p) =>
    !p.exclusion && p.access && p.assigned && p.state === "OPEN" && !p.draft && !p.done;
  const paused = (p) => state().paused || state().pausedRepos.includes(p.repo);
  const forPr = (p) =>
    all("run")
      .filter((r) => r.key === p.key)
      .sort((a, b) => b.seq - a.seq);
  const invalidate = (r, status, reason) => {
    workers.get(r.id)?.controller.abort();
    update(r, { status, error: reason, generation: r.generation + 1, finished: now() });
    event(now(), status, r.id);
  };
  let ruleSource,
    rulesError = "",
    rules = compileMyWorkExclusions([]);
  const excludedBy = (p) =>
    rules.match({
      repo: p.repo,
      number: p.number,
      title: p.title,
      author: p.authorName,
      sourceBranch: p.sourceBranch,
    });
  function exclude(p, rule) {
    if (background && (background.key === p.key || background.sourceKey === p.key))
      background.controller.abort();
    for (const run of forPr(p)) {
      if (active(run)) invalidate(run, "cancelled", "Excluded by My work");
      const alert = get("alert", run.id);
      if (alert && !alert.read && alert.status !== "suppressed")
        put("alert", run.id, { ...alert, status: "suppressed" });
    }
    return put("pr", p.key, { ...p, exclusion: rule });
  }
  function syncExclusions() {
    let lines;
    try {
      lines = readExclusions();
    } catch {
      if (!rulesError) {
        rulesError =
          "Could not read My work PR exclusions. Reviews are on hold until settings are readable.";
        background?.controller.abort();
        commit(() => {
          for (const r of all("run"))
            if (r.status === "working")
              invalidate(
                { ...r, deadline: 0, remainingMs: 0, started: 0, attempt: 0 },
                "queued",
                rulesError,
              );
        });
      }
      return false;
    }
    rulesError = "";
    const next = JSON.stringify(lines);
    if (next === ruleSource) return true;
    ruleSource = next;
    rules = compileMyWorkExclusions(lines);
    commit(() => {
      let rescan = false;
      for (const p of all("pr")) {
        const rule = excludedBy(p);
        if (rule && rule !== p.exclusion) exclude(p, rule);
        // Keep the block until the next fresh assignment and revision check.
        if (!rule && p.exclusion) {
          put("pr", p.key, { ...p, rescan: true });
          rescan = true;
        }
      }
      const feeds = state().feeds;
      if (rescan && feeds.OPEN) set({ feeds: { ...feeds, OPEN: { ...feeds.OPEN, next: 0 } } });
    });
    return true;
  }
  function enqueue(p, mode, delay = 0) {
    const id = NodeCrypto.randomUUID(),
      seq = event(now(), "Queued", id);
    const r = {
      id,
      seq,
      mode,
      key: p.key,
      repo: p.repo,
      number: p.number,
      title: p.title,
      head: p.head,
      version: p.version,
      occurrence: p.occurrence,
      created: now(),
      due: now() + delay,
      status: "queued",
      attempt: 0,
      generation: 0,
      stages: blank(),
      tokens: 0,
      cost: 0,
      unit,
      models,
      rubric,
      bundle: [],
      error: "",
      worker: "",
      heartbeat: 0,
      deadline: 0,
      started: 0,
      finished: 0,
    };
    return put("run", id, r);
  }
  function observe(detail, history) {
    const { description: _description, ...info } = detail;
    const saved = get("pr", info.key);
    if (!saved && !info.assigned) return;
    const rule = excludedBy(info);
    if (rule) {
      // Preserve the last fully compared version. Skipping then restoring the same
      // head must not create another live review or make an old report current.
      return exclude(
        {
          comparisons: [],
          muted: false,
          ...saved,
          key: info.key,
          repo: info.repo,
          number: info.number,
          assigned: info.assigned,
          authorName: info.authorName,
          sourceBranch: info.sourceBranch,
          title: info.title,
          state: info.state,
          draft: info.draft,
          access: true,
          checked: now(),
          skippedHead: info.skippedHead ?? info.head,
          skippedContext: info.context,
          skippedDestination: info.destination,
          closedAt: info.state === "OPEN" ? 0 : saved?.closedAt || now(),
        },
        rule,
      );
    }
    const old = saved?.version ? saved : undefined;
    const changed = !!old && old.version !== info.version;
    const occurrence = (old?.occurrence ?? 1) + Number(changed);
    const events = new Map((old?.events ?? []).map((e) => [e.id, e]));
    for (const e of history ?? []) {
      for (const prev of events.values())
        if (prev.observed && prev.kind === e.kind && prev.actor === e.actor && prev.at === e.at)
          events.delete(prev.id);
      events.set(e.id, e);
    }
    for (const vote of info.participants) {
      if (
        !vote.at ||
        [...events.values()].some(
          (e) => e.actor === vote.actor && e.kind === vote.kind && e.at === vote.at,
        )
      )
        continue;
      const e = {
        ...vote,
        commit: null,
        bot: false,
        observed: true,
        id: hash([vote.actor, vote.kind, vote.at]),
      };
      events.set(e.id, e);
    }
    for (const prev of old?.participants ?? []) {
      if (
        !changed &&
        !info.participants.some((x) => x.actor === prev.actor) &&
        info.state === "OPEN"
      ) {
        const e = {
          kind: "withdraw",
          actor: prev.actor,
          commit: null,
          at: now(),
          id: hash([prev, "withdraw"]),
          observed: true,
        };
        events.set(e.id, e);
      }
    }
    const mine = info.participants.find((x) => x.actor === owner);
    const done =
      !!mine &&
      (!old ||
        (!changed && old.done) ||
        mine.at >= (changed ? now() : old.firstSeen) ||
        !old.participants.some((x) => x.actor === owner && x.at === mine.at));
    const p = {
      ...old,
      ...info,
      exclusion: undefined,
      skippedHead: undefined,
      skippedContext: undefined,
      skippedDestination: undefined,
      access: true,
      done,
      occurrence,
      firstSeen: !old || changed ? now() : old.firstSeen,
      checked: now(),
      events: [...events.values()].map((e) =>
        history && e.kind === "comment" && !history.some((h) => e.id === h.id)
          ? { ...e, deleted: true }
          : e,
      ),
      muted: old?.muted ?? false,
      comparisons: old?.comparisons ?? [],
      closedAt: info.state === "OPEN" ? 0 : old?.closedAt || now(),
      rechecked:
        info.state !== "OPEN" &&
        (old?.rechecked || (!!old?.closedAt && now() - old.closedAt >= day && !!history)),
      rescan: !history && old?.rescan,
    };
    const runs = forPr(p);
    for (const r of runs) {
      if (r.occurrence !== occurrence || !allowed(p)) {
        if (active(r))
          invalidate(
            r,
            changed ? "superseded" : "cancelled",
            changed ? "Revision changed" : done ? "Already reviewed" : "No longer eligible",
          );
        const alert = get("alert", r.id);
        if (alert && !alert.read) put("alert", r.id, { ...alert, status: "suppressed" });
      }
    }
    if (allowed(p)) {
      const latest = runs.find((r) => r.occurrence === occurrence);
      if (!latest && p.retired !== occurrence) enqueue(p, "live", changed ? minute : 0);
      else if (
        old &&
        !allowed(old) &&
        latest?.status === "cancelled" &&
        latest.error !== "Cancelled by operator"
      ) {
        update(latest, {
          status: "queued",
          due: now(),
          deadline: 0,
          remainingMs: 0,
          attempt: 0,
          started: 0,
          error: "",
          generation: latest.generation + 1,
        });
      } else if (
        old &&
        !old.exclusion &&
        !allowed(old) &&
        latest?.sealed &&
        !p.muted &&
        !get("alert", latest.id)?.read
      ) {
        put("alert", latest.id, { id: latest.id, status: "pending", at: now(), attempts: 0 });
      }
    }
    if (!old && p.state !== "OPEN") event(now(), "Missed before review", p.key);
    if (history) {
      for (const d of all("diagnosis").filter((x) => x.key === p.key && x.label?.sourceComment)) {
        if (!history.some((e) => e.id === d.label.sourceComment && !e.deleted))
          del("diagnosis", d.id);
      }
      p.comparisons = timeline(p, runs, [owner, ...(trusted[p.repo] ?? [])], labels());
      if (!state().frozen && p.state === "MERGED") reconcileLessons(db, p, labels(), models, now());
    }
    put("pr", p.key, p);
    return p;
  }
  async function refresh(ref, full = false) {
    const key = ref.repo + "#" + ref.number;
    const session = verifiedPrs;
    const previous = observations.get(key);
    const task = (previous ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        try {
          const last = ref.key
            ? get("pr", ref.key)
            : all("pr").find((p) => p.repo === ref.repo && p.number === ref.number);
          if (stopped) return;
          let info = await host.detail(last ?? ref, excludedBy);
          if (stopped || !syncExclusions()) return;
          if (!info.assigned && !get("pr", info.key)) return;
          // The rule may have been removed while Bitbucket was returning metadata.
          if (info.skippedHead && !excludedBy(info)) {
            info = await host.detail(last ?? ref);
            if (stopped) return;
          }
          const history = full && !excludedBy(info) ? await host.history(info) : undefined;
          if (stopped || session !== verifiedPrs || !syncExclusions()) return;
          const p = commit(() => observe(info, history));
          if (p) session.add(p.key);
          return p && { ...p, description: info.description };
        } catch (e) {
          if (stopped || session !== verifiedPrs) return;
          const old = ref.key
            ? get("pr", ref.key)
            : all("pr").find((p) => p.repo === ref.repo && p.number === ref.number);
          if (old)
            commit(() => {
              put("pr", old.key, { ...old, access: false });
              for (const r of forPr(old)) {
                if (active(r) && e.message === "Access unavailable")
                  invalidate(r, "cancelled", "Access unavailable");
                const a = get("alert", r.id);
                if (a && !a.read && a.status !== "suppressed")
                  put("alert", r.id, { ...a, status: "pending" });
              }
            });
          throw e;
        }
      });
    observations.set(key, task);
    try {
      return await task;
    } finally {
      if (observations.get(key) === task) observations.delete(key);
    }
  }
  async function poll(force = false) {
    if (stopped || !enabled || scanning || state().paused || !syncExclusions()) return;
    scanning = true;
    try {
      const session = await checkIdentity();
      // Before resuming after a restart or account outage, reconcile saved assignments first.
      const recovering = !validated;
      for (const feed of ["OPEN", "MERGED", "DECLINED"]) {
        if (stopped || session !== verifiedPrs) return;
        const at = now(),
          prev = state().feeds[feed] ?? {};
        if (!force && !recovering && at < (prev.next ?? 0)) continue;
        scan = { feed, repo: "", number: 0, checked: 0, total: 0 };
        let error = "",
          count = 0;
        try {
          const refs = await host.discover(feed, (prev.ok || state().created) - 10 * minute);
          if (stopped || session !== verifiedPrs) return;
          const pending = new Map(refs.map((r) => [r.repo + "#" + r.number, r]));
          if (feed === "OPEN")
            for (const p of all("pr")) {
              if (!p.closedAt || p.rescan || (!p.rechecked && at >= p.closedAt + day))
                pending.set(p.repo + "#" + p.number, p);
            }
          scan.total = pending.size;
          for (const ref of pending.values()) {
            // Only identify a PR on the board after verifying that it belongs to this inbox.
            const known = ref.key && get("pr", ref.key)?.access;
            scan.repo = known ? ref.repo : "";
            scan.number = known ? ref.number : 0;
            scan.checked = count;
            if (stopped) return;
            if (state().paused) throw new ReadError("Paused during scan");
            try {
              await refresh(ref, true);
              // Never advance a feed past requests skipped during a settings outage.
              if (rulesError || session !== verifiedPrs) return;
              count++;
            } catch (e) {
              error = e instanceof ReadError ? e.message : "Incomplete activity";
              if (e.delay) throw e;
            }
          }
        } catch (e) {
          error = e instanceof ReadError ? e.message : "Discovery unavailable";
        }
        if (stopped || session !== verifiedPrs) return;
        commit(() =>
          set({
            feeds: {
              ...state().feeds,
              [feed]: {
                ok: error ? (prev.ok ?? 0) : at,
                count,
                error,
                attempt: at,
                next:
                  at +
                  (error
                    ? minute + Math.random() * 10000
                    : feed === "OPEN"
                      ? 2 * minute
                      : 10 * minute),
              },
            },
          }),
        );
      }
      validated = true;
      set({ error: "", retry: 0 });
    } catch (error) {
      if (!stopped && !(error instanceof Stale)) {
        resetValidation();
        set({ error: "Check Bitbucket identity or connection", retry: now() + minute });
      }
    } finally {
      scan = null;
      scanning = false;
    }
  }
  const currencyDay = () => new Date(now()).toISOString().slice(0, 10);
  function reserve(pool, amount) {
    const date = currencyDay(),
      key = (unit === "calls" ? "cli:" : "") + pool + date;
    const spent = state().spent[key] ?? 0;
    if (!Number.isFinite(amount) || amount <= 0) throw Error("Invalid usage");
    if (unit !== "calls" && spent + amount > limits[pool]) throw new Budget();
    set({ spent: { ...state().spent, [key]: spent + amount } });
    return (cost) =>
      set({ spent: { ...state().spent, [key]: state().spent[key] - amount + cost } });
  }
  function claim(r, slot) {
    const at = now();
    // A review begun under earlier rules starts again under these, with full time.
    if (r.rubric !== rubric) {
      const snapshot = get("snapshot", r.id);
      const bundle = snapshot ? bundleFor(db, snapshot, r.models) : [];
      r = { ...r, rubric, bundle, deadline: 0, remainingMs: 0 };
    }
    const next = update(r, {
      status: "working",
      workerModels: r.workerModels ?? workerModels,
      worker: "Worker " + slot,
      attempt: r.attempt + 1,
      generation: r.generation + 1,
      started: r.started || at,
      deadline: r.deadline || at + (r.remainingMs || workTime),
      remainingMs: 0,
      heartbeat: at,
      lease: at + 90000,
      stages: blank(),
      error: "",
    });
    event(at, "Claimed", r.id);
    return next;
  }
  function owned(r) {
    const current = get("run", r.id);
    if (
      !current ||
      current.generation !== r.generation ||
      current.status !== "working" ||
      current.lease <= now() ||
      current.deadline <= now()
    )
      throw new Stale();
    return current;
  }
  async function delivery(id) {
    const a = get("alert", id),
      r = get("run", id);
    if (stopped || !a || a.status !== "pending" || a.next > now() || !validated || paused(r))
      return;
    try {
      const session = await checkIdentity();
      if (session !== verifiedPrs || paused(r)) return;
      const p = await refresh(get("pr", r.key));
      if (stopped || session !== verifiedPrs || !syncExclusions()) return;
      commit(() => {
        const current = get("alert", id);
        if (current.status !== "pending" || current.read) return;
        const send =
          p && allowed(p) && !p.muted && p.occurrence === r.occurrence && r.sealed && !r.late;
        put("alert", id, {
          ...current,
          status: send ? "ready" : "suppressed",
          attempts: current.attempts + 1,
        });
        if (send) event(now(), "Review ready", id);
      });
    } catch {
      if (stopped) return;
      const current = get("alert", id);
      if (current?.status === "pending")
        put("alert", id, { ...current, attempts: current.attempts + 1, next: now() + minute });
    }
  }
  async function live(r, controller) {
    const rejected = [];
    const reviewFailure = (e) =>
      [cliFailureReason(e), ...rejected].filter(Boolean).join(". ") || undefined;
    const current = async () => {
      if (!validated) throw new ReadError("Freshness unknown");
      const p = await refresh(get("pr", r.key));
      owned(r);
      if (stopped) throw new Stale();
      if (!validated) throw new ReadError("Freshness unknown");
      if (!p || !allowed(p) || p.occurrence !== r.occurrence) throw new Stale();
      return p;
    };
    try {
      const before = await current();
      let snapshot = get("snapshot", r.id);
      if (!snapshot) {
        snapshot = await host.snapshot(before);
        await current();
        const bundle = bundleFor(db, snapshot, r.models);
        const job = owned(r);
        commit(() => {
          update(job, {
            bundle,
            digest: snapshot.digest ?? "",
            base: snapshot.base ?? "",
            destination: before.destination,
          });
          put("snapshot", r.id, snapshot);
        });
      }
      const pinned = owned(r);
      const expected = workerModels && pinned.workerModels ? cliLabel(pinned.workerModels) : models;
      if (pinned.models !== expected) throw new ReadError("Pinned configuration changed");
      const call = async (who, stage, system, data) => {
        if (stopped || !syncExclusions()) throw new Stale();
        const currentJob = owned(r);
        const key = r.id + ":" + who + ":" + stage;
        const cache = get("pass", key);
        const digest = hash([pinned.models, system, data]);
        const reject = (problem) => {
          const name = who === "codex" ? "Codex" : "Claude";
          rejected.push(name + " " + stage + " rejected — " + problem);
          throw Error("Rejected review pass");
        };
        if (cache?.digest === digest) {
          // Earlier versions persisted model output before checking its evidence.
          const reason = passProblem(stage, cache.answer, data);
          if (reason) reject(reason);
          update(currentJob, { stages: { ...currentJob.stages, [who]: stage + " complete" } });
          return cache.answer;
        }
        // Older workers kept the rejection even after a successful correction.
        // Only treat it as terminal when there is no validated replacement.
        const previous = currentJob.rejected?.[who];
        if (previous?.digest === digest) reject(previous.problem);
        update(currentJob, { stages: { ...currentJob.stages, [who]: stage } });
        const result = await infer(
          who,
          system,
          data,
          controller.signal,
          (n) => reserve("live", n),
          pinned.workerModels,
        );
        // A cancelled provider can still return a late response. Check ownership
        // before opening a transaction so cancellation cannot poison the store.
        if (stopped || !syncExclusions()) throw new Stale();
        const job = owned(r);
        const problem = passProblem(stage, result.answer, data);
        commit(() => {
          update(job, {
            cost: job.cost + result.cost,
            tokens: job.tokens + result.tokens,
            stages: { ...job.stages, [who]: stage + (problem ? " rejected" : " complete") },
            ...(problem && { rejected: { ...job.rejected, [who]: { digest, problem } } }),
          });
          if (!problem) put("pass", key, { digest, answer: result.answer });
        });
        if (problem) reject(problem);
        return result.answer;
      };
      // A failed final access check may retry the Bitbucket read. Keep a
      // terminal partial result private and unsealed until that check succeeds.
      let report = get("report", r.id);
      try {
        report ??= await pair(snapshot, pinned.bundle, call);
      } catch (e) {
        if (e instanceof Stale || e instanceof Budget) throw e;
        if (e instanceof CliTimeout && canRetry(r, now())) throw e;
        report = e.partial;
        if (!report) throw e;
        report.summary = reviewFailure(e) ?? report.summary;
        owned(r);
        put("report", r.id, report);
      }
      const p = await current();
      if (stopped || !syncExclusions()) throw new Stale();
      const job = owned(r);
      commit(() => {
        const at = now();
        const late = p.events.some(
          (e) =>
            e.actor === owner &&
            ["approve", "changes"].includes(e.kind) &&
            e.at >= p.firstSeen &&
            e.at <= at,
        );
        const previous = forPr(p).find((x) => x.sealed && x.occurrence < r.occurrence);
        const identity = (f) => f.path + " · " + f.category;
        const old = new Set(
          ((previous && get("report", previous.id)?.retained) || []).map(identity),
        );
        const next = new Set(report.retained.map(identity));
        const delta = previous
          ? {
              previous: previous.id,
              carried: [...next].filter((x) => old.has(x)),
              added: [...next].filter((x) => !old.has(x)),
              absent: report.vote === "human" ? [] : [...old].filter((x) => !next.has(x)),
            }
          : null;
        put("report", r.id, { ...report, delta });
        update(job, {
          status: report.vote === "human" ? "needs human" : "ready",
          vote: report.vote,
          sealed: at,
          late,
          finished: at,
        });
        event(at, "Sealed", r.id);
        put("alert", r.id, {
          id: r.id,
          status: late || p.muted ? "suppressed" : "pending",
          at,
          attempts: 0,
        });
        if (r.mode === "live")
          for (const v of job.bundle) {
            const rule = get("lesson", v.id);
            if (rule?.status === "active" && rule.monitor.length < 10)
              put("lesson", v.id, { ...rule, monitor: [...rule.monitor, r.id] });
          }
      });
    } catch (e) {
      if (stopped || e instanceof Stale) return;
      const job = get("run", r.id);
      if (job.status !== "working" || job.generation !== r.generation) return;
      const remainingMs = job.deadline - now();
      const retry = canRetry(job, now());
      const budget = e instanceof Budget;
      let error = reviewFailure(e) ?? "Model or provider unavailable";
      if (budget) error = "Daily budget reached";
      else if (e instanceof ReadError) error = e.message;
      const due = budget
        ? Math.ceil(now() / day) * day
        : now() + Math.max(e.delay || 0, 5000 * r.attempt + Math.random() * 2000);
      commit(() => {
        update(job, {
          status: budget || retry ? "queued" : "failed",
          error,
          due,
          // Time spent queued, paused or revalidating access is not worker time.
          ...(retry ? { deadline: 0, remainingMs } : {}),
          ...(budget ? { deadline: 0, remainingMs: 0, attempt: 0 } : {}),
          generation: job.generation + 1,
        });
        event(now(), error, r.id);
      });
    }
  }
  function reap() {
    const at = now();
    for (const r of all("run")) {
      if (!active(r)) continue;
      // Older installations and interrupted workers can still have an absolute
      // deadline in the queue. Freeze the balance before a paused startup scan.
      if (r.status === "queued" && r.deadline > at && (!validated || paused(r))) {
        // An expired lease can still carry the original enqueue time.
        const heldSince = Math.max(r.due, r.finished, r.heartbeat, r.deadline - workTime);
        update(r, { remainingMs: r.deadline - Math.min(at, heldSince), deadline: 0 });
      } else if (r.deadline && r.deadline <= at) invalidate(r, "failed", "Deadline exceeded");
      else if (r.status === "working" && r.lease <= at) {
        invalidate(r, r.attempt >= 3 ? "failed" : "queued", "Lease expired");
      } else if (
        r.status === "working" &&
        workers.get(r.id)?.generation === r.generation &&
        at - r.heartbeat >= 15000
      ) {
        update(r, { heartbeat: at, lease: at + 90000 });
      }
    }
  }
  function dispatch() {
    reap();
    if (!enabled || !validated || state().paused || !syncExclusions()) return;
    const queue = all("run").filter(
      (r) => r.status === "queued" && r.due <= now() && !paused(r) && allowed(get("pr", r.key)),
    );
    while (queue.length && workers.size + Number(!!background) < 2) {
      queue.sort(
        (a, b) =>
          Math.floor(a.created / minute) - Math.floor(b.created / minute) ||
          Number(a.repo === lastRepo) - Number(b.repo === lastRepo) ||
          b.seq - a.seq,
      );
      const next = queue.shift();
      if (workers.has(next.id)) continue;
      const slot = [...workers.values()].some((w) => w.slot === 1) ? 2 : 1;
      const job = commit(() => claim(next, slot));
      lastRepo = job.repo;
      const controller = new AbortController();
      const entry = { slot, generation: job.generation, controller };
      workers.set(job.id, entry);
      entry.done = live(job, controller).finally(() => workers.delete(job.id));
    }
  }
  function maintenance() {
    if (now() - lastMaintenance < 60 * minute) return;
    lastMaintenance = now();
    commit(() => {
      for (const r of all("run")) {
        if (active(r)) continue;
        const age = now() - (r.finished || r.created);
        if (age > 30 * day && !r.expired) {
          del("snapshot", r.id);
          for (const who of ["codex", "claude"])
            for (const stage of stages) del("pass", r.id + ":" + who + ":" + stage);
          update(r, { expired: true });
        }
        if (age > 90 * day) {
          del("report", r.id);
          del("report", "shadow:" + r.id);
          del("alert", r.id);
          const p = get("pr", r.key);
          if (p && r.mode === "live" && r.occurrence === p.occurrence)
            put("pr", p.key, { ...p, retired: r.occurrence });
          del("run", r.id);
        }
      }
      for (const p of all("pr"))
        if (p.closedAt && now() - p.closedAt > 90 * day && !forPr(p).length) del("pr", p.key);
      for (const a of all("diagnosis"))
        if (!get("pr", a.key) || now() - a.at > 90 * day) del("diagnosis", a.id);
      for (const a of all("receipt")) if (now() - a.at > day) del("receipt", a.id);
      for (const l of all("lesson"))
        if (
          l.status === "active" &&
          (l.rubric !== rubric || l.models !== models || l.text !== lessonText(l.category, l.mode))
        )
          revert(db, l, now(), "Configuration or policy changed");
    });
  }
  function backgroundWork() {
    if (
      !enabled ||
      !validated ||
      background ||
      workers.size ||
      state().frozen ||
      state().paused ||
      state().nextReplay > now() ||
      !syncExclusions()
    )
      return;
    const needsShadow = (id) => {
      const run = get("run", id);
      const p = run && get("pr", run.key);
      return p?.access && !p.exclusion && get("snapshot", id) && !get("report", "shadow:" + id);
    };
    const monitored = all("lesson").find(
      (l) =>
        l.status === "active" && l.models === models && !paused(l) && l.monitor.some(needsShadow),
    );
    const shadow = monitored?.monitor.find(needsShadow);
    const diagnosis = shadow ? null : investigate(db, models);
    const test = shadow || diagnosis ? null : evaluation(db, labels(), models, now());
    if (!test && !shadow && !diagnosis) return;
    const snap = shadow ? get("snapshot", shadow) : test?.case.snapshot;
    const bundle = shadow ? monitored.parent : test?.bundle;
    const taskModels = models,
      taskIds = workerModels;
    const controller = new AbortController(),
      start = now();
    const work = {
      controller,
      start,
      stages: blank(),
      cost: 0,
      kind: shadow ? "Shadow" : diagnosis ? "Diagnosis" : "Replay",
      target: shadow || diagnosis?.run.id || test.rule.id,
      key: shadow ? get("run", shadow).key : diagnosis?.run.key || test.case.key,
      sourceKey: test?.rule.key,
    };
    background = work;
    const canFinish = () =>
      !stopped &&
      syncExclusions() &&
      !controller.signal.aborted &&
      !state().frozen &&
      !state().paused;
    work.done = (async () => {
      try {
        const invoke = async (who, stage, system, data) => {
          if (stopped || !syncExclusions()) throw new Stale();
          controller.signal.throwIfAborted();
          work.stages[who] = stage;
          const response = await infer(
            who,
            system,
            data,
            AbortSignal.any([controller.signal, AbortSignal.timeout(workTime)]),
            (n) => reserve(shadow ? "shadow" : "replay", n),
            taskIds,
          );
          work.cost += response.cost;
          return response.answer;
        };
        if (diagnosis) {
          const answers = await Promise.allSettled(
            ["codex", "claude"].map((w) =>
              invoke(w, "diagnosis", diagnosis.system, diagnosis.data),
            ),
          );
          if (answers.some((a) => a.status === "rejected"))
            throw answers.find((a) => a.status === "rejected").reason;
          if (!canFinish()) return;
          commit(() => {
            diagnosis.finish(answers.map((a) => a.value));
            const p = structuredClone(get("pr", diagnosis.run.key));
            reconcileLessons(db, p, labels(), taskModels, now());
            put("pr", p.key, p);
          });
          return;
        }
        const result = await pair(snap, bundle, invoke);
        if (!canFinish()) return;
        commit(() => {
          if (shadow) {
            put("report", "shadow:" + shadow, result);
            const p = structuredClone(get("pr", get("run", shadow).key));
            if (p.state === "MERGED") {
              reconcileLessons(db, p, labels(), taskModels, now());
              put("pr", p.key, p);
            }
          } else test.finish(result, work.cost, Math.max(1, now() - start), labels());
          set({ replayError: "", nextReplay: 0 });
        });
      } catch (e) {
        if (!controller.signal.aborted)
          set({
            replayError:
              e instanceof Budget
                ? "Evaluation budget reached"
                : (cliFailureReason(e) ?? "Replay unavailable"),
            nextReplay: now() + 10 * minute,
          });
      } finally {
        background = null;
      }
    })();
  }
  function knownPr(ref) {
    const repo = (ref.workspace + "/" + ref.repo).toLowerCase();
    return all("pr").find((p) => p.repo.toLowerCase() === repo && p.number === ref.number);
  }
  const latestRun = (p) => forPr(p).find((r) => r.occurrence === p.occurrence);
  function currentRun(ref) {
    if (!ref || stopped || rulesError) return;
    const p = knownPr(ref);
    if (p && fresh(p) && !p.exclusion && p.assigned && !p.draft && p.state === "OPEN")
      return latestRun(p);
  }
  // Only an already stored report can trigger a priority read. The caller's
  // workspace/repo identifies a record, never an arbitrary Bitbucket target.
  async function checkSaved(ref) {
    if (!enabled || stopped || !syncExclusions()) return "unavailable";
    const p = knownPr(ref);
    if (state().paused && !currentRun(ref)) return "paused";
    if (!p || excludedBy(p) || (fresh(p) && !p.exclusion) || !latestRun(p)?.sealed) return;
    const pending = lookups.get(p.key);
    if (pending) return pending;
    const check = (async () => {
      try {
        const session = await checkIdentity();
        if (state().paused) return "paused";
        if (session !== verifiedPrs) return "unavailable";
        // Join an existing read of this PR, independent of other PRs and feeds.
        const observed = await (observations.get(p.repo + "#" + p.number) ?? refresh(p));
        if (!observed || stopped || session !== verifiedPrs) return "unavailable";
      } catch {
        return "unavailable";
      }
    })();
    lookups.set(p.key, check);
    try {
      return await check;
    } finally {
      lookups.delete(p.key);
    }
  }
  const staleRun = (p, r) =>
    p.occurrence !== r.occurrence ||
    Boolean(
      p.skippedHead &&
      (p.skippedHead !== r.head ||
        p.skippedContext !== p.context ||
        p.skippedDestination !== p.destination),
    );
  async function reveal(id, ref) {
    const r = get("run", id);
    if (!enabled || stopped || !r?.sealed) return { status: "unavailable" };
    if (ref) {
      const pr = knownPr(ref);
      // A once-verified row may expire between rendering and clicking Reveal.
      // Still check the assignment and exact revision again before returning it.
      if (pr?.key !== r.key || !verifiedPrs.has(r.key) || latestRun(pr)?.id !== id)
        return { status: "unavailable" };
    }
    try {
      const session = await checkIdentity();
      if (stopped || session !== verifiedPrs || !syncExclusions()) return { status: "unavailable" };
      const p = await refresh(get("pr", r.key));
      if (stopped || session !== verifiedPrs || !p?.access || (ref && currentRun(ref)?.id !== id))
        return { status: "unavailable" };
      return commit(() => {
        const report = get("report", id);
        if (!report) return { status: "unavailable" };
        const current = get("run", id);
        if (!current.revealed) {
          update(current, { revealed: now() });
          event(now(), "Report revealed", id);
        }
        const a = get("alert", id);
        if (a) put("alert", id, { ...a, read: true, status: "read" });
        return { status: staleRun(p, r) ? "stale" : "current", report: shown(report) };
      });
    } catch {
      return { status: "unavailable" };
    }
  }
  // The owner's Inbox refresh reads its open PRs now, ahead of their turn in a
  // scan. A request made during a recheck gets that recheck's answer.
  let rechecking;
  function recheck() {
    if (!enabled || stopped || state().paused || !syncExclusions()) return "unavailable";
    rechecking ??= (async () => {
      try {
        const session = await checkIdentity();
        const listed = new Set(
          all("run")
            .filter((r) => {
              const a = get("alert", r.id);
              return a?.read || a?.status === "ready";
            })
            .map((r) => r.key),
        );
        const waiting = all("pr").filter(
          (p) => listed.has(p.key) && p.access && !p.exclusion && p.state === "OPEN",
        );
        let complete = true,
          limited = false;
        const halted = () => limited || stopped || state().paused;
        await Promise.all(
          Array.from({ length: 4 }, async () => {
            while (waiting.length && !halted()) {
              const p = waiting.pop();
              try {
                // Join a read of this PR that a scan has already started.
                if (!(await (observations.get(p.repo + "#" + p.number) ?? refresh(p))))
                  complete = false;
              } catch (e) {
                complete = false;
                limited ||= !!e.delay;
              }
            }
          }),
        );
        return complete && !waiting.length && session === verifiedPrs ? "ok" : "unavailable";
      } catch {
        return "unavailable";
      } finally {
        rechecking = undefined;
      }
    })();
    return rechecking;
  }
  function command({ requestId, action, target, version }) {
    if (action === "recheck") return recheck();
    const digest = hash([action, target, version]),
      prev = get("receipt", requestId);
    if (prev) return prev.digest === digest ? prev.answer : "conflict";
    if (action === "rerun" && enabled && !syncExclusions()) return "conflict";
    if (!enabled || version !== state().seq) return "conflict";
    const r = get("run", target),
      p = r && get("pr", r.key),
      rule = get("lesson", target);
    return commit(() => {
      switch (action) {
        case "pause":
        case "resume":
          set({ paused: action === "pause", retry: 0 });
          if (action === "pause") background?.controller.abort();
          else resetValidation();
          break;
        case "freeze":
        case "unfreeze":
          set({ frozen: action === "freeze" });
          if (action === "freeze") background?.controller.abort();
          else {
            set({ feeds: {}, nextReplay: 0 });
            for (const p of all("pr")) if (p.closedAt) put("pr", p.key, { ...p, rescan: true });
          }
          break;
        case "stopRepo":
        case "startRepo":
          if (!p) return "conflict";
          set({
            pausedRepos: [
              ...state().pausedRepos.filter((x) => x !== p.repo),
              ...(action === "stopRepo" ? [p.repo] : []),
            ],
          });
          if (action === "stopRepo") background?.controller.abort();
          break;
        case "cancel":
          if (!r || !active(r)) return "conflict";
          invalidate(r, "cancelled", "Cancelled by operator");
          break;
        case "rerun":
          if (!p || !allowed(p) || r.occurrence !== p.occurrence || forPr(p).some(active))
            return "conflict";
          enqueue(p, "manual");
          break;
        case "mute":
        case "unmute":
          if (!p || p.exclusion) return "conflict";
          put("pr", p.key, { ...p, muted: action === "mute" });
          for (const run of forPr(p)) {
            const a = get("alert", run.id);
            if (a && !a.read && run.occurrence === p.occurrence && !run.late)
              put("alert", run.id, { ...a, status: action === "mute" ? "suppressed" : "pending" });
          }
          break;
        case "revert":
          if (rule?.status !== "active") return "conflict";
          revert(db, rule, now(), "Operator reverted");
          background?.controller.abort();
          break;
        default:
          return "conflict";
      }
      event(now(), action, target);
      put("receipt", requestId, { id: requestId, digest, at: now(), answer: "ok" });
      return "ok";
    });
  }
  function view(cursor = 0, focus, ref) {
    const s = state(),
      at = now();
    const prs = all("pr").filter((p) => p.access && (validated || verifiedPrs.has(p.key)));
    const keys = new Map(prs.map((p) => [p.key, p]));
    const runs = all("run")
      .filter((r) => keys.has(r.key))
      .sort((a, b) => b.seq - a.seq);
    const recommendation = currentRun(ref);
    const visible = runs.filter((r) => !cursor || r.seq < cursor).slice(0, 50);
    const linked = !cursor && focus ? runs.find((r) => r.id === focus) : null;
    const queue = runs.filter((r) => r.status === "queued");
    const ready = (r) => {
      const a = get("alert", r.id);
      return (
        a?.status === "ready" &&
        !a.read &&
        !s.paused &&
        !rulesError &&
        !keys.get(r.key).exclusion &&
        !s.pausedRepos.includes(r.repo) &&
        fresh(keys.get(r.key))
      );
    };
    // Reruns and new revisions leave earlier runs behind. Queue lists a PR by its
    // newest run that was not cancelled. Inbox lists it by its newest report that
    // the owner has read or can read now.
    const newest = new Map(),
      newestReport = new Map();
    for (const r of runs) {
      if (!newest.has(r.key) && r.status !== "cancelled") newest.set(r.key, r.id);
      if (!newestReport.has(r.key) && (get("alert", r.id)?.read || ready(r)))
        newestReport.set(r.key, r.id);
    }
    const unread = runs.filter((r) => ready(r) && newestReport.get(r.key) === r.id);
    // Revealing a ready alert outside the history page must not evict it
    // from the next refresh. Only include rows that still pass access checks.
    const recentReads = cursor
      ? []
      : runs
          .filter((r) => r.revealed && !keys.get(r.key).exclusion)
          .sort((a, b) => b.revealed - a.revealed)
          .slice(0, 40);
    const rows = [
      ...new Set([
        ...(linked ? [linked] : []),
        ...(recommendation ? [recommendation] : []),
        ...runs.filter((r) => r.status === "working"),
        ...(!cursor ? unread.slice(0, 40) : []),
        ...visible,
        ...recentReads,
      ]),
    ].map((r) => {
      const p = keys.get(r.key),
        a = get("alert", r.id);
      const stale = staleRun(p, r);
      return {
        id: r.id,
        repo: r.repo,
        number: r.number,
        title: r.title.slice(0, 300),
        author: (p.authorName ?? "").slice(0, 100),
        head: r.head,
        worker: r.worker,
        status: r.status,
        stages: r.stages,
        started: r.started,
        created: r.created,
        finished: r.finished,
        heartbeat: r.heartbeat,
        deadline: r.deadline,
        attempt: r.attempt,
        tokens: r.tokens,
        cost: r.cost,
        unit: r.unit ?? "usd",
        error: r.error,
        muted: p.muted,
        excluded: !!p.exclusion,
        paused: s.pausedRepos.includes(p.repo),
        stale,
        host: p.state,
        mode: r.mode,
        canRun: !rulesError && !stale && allowed(p) && !forPr(p).some(active),
        hasReport: !!r.sealed,
        alert: a?.read
          ? "read"
          : a?.status === "ready" && !ready(r)
            ? "pending"
            : (a?.status ?? ""),
        version: r.rubric.slice(0, 8),
        rules: r.bundle.map((v) => v.id.slice(0, 8)),
        reverted: r.bundle.some((v) => get("lesson", v.id)?.status === "reverted"),
        models: r.models,
        late: !!r.late,
        latest: newest.get(r.key) === r.id,
        latestReport: newestReport.get(r.key) === r.id,
      };
    });
    const reports = runs.filter((r) => r.sealed && r.mode === "live"),
      outcomes = prs.flatMap((p) =>
        p.comparisons.map((c) => ({
          ...c,
          // Never leak a prediction through Learning before the owner reveals the report.
          prediction: p.state === "OPEN" && !get("run", c.run)?.revealed ? "" : c.prediction,
          head: get("run", c.run)?.head ?? "",
          repo: p.repo,
          number: p.number,
        })),
      );
    const verified = outcomes.filter((c) => !c.reason),
      issues = [
        ...new Map(verified.filter((c) => c.issue).map((c) => [c.fingerprint, c])).values(),
      ];
    const lessonRows = all("lesson")
      .filter((l) => keys.has(l.key) || (validated && l.historical))
      .slice(-50)
      .reverse()
      .map((l) => ({
        id: l.id,
        repo: l.repo,
        path: l.path,
        text: l.text,
        status: l.status,
        reason: l.reason,
        total: l.total ?? 0,
        completed: l.rows.length,
        source: l.source,
        observed: l.monitor.length,
        parent: l.parent.map((x) => x.id.slice(0, 8)),
        results: l.rows
          .flatMap((x, i) =>
            i % 2
              ? [
                  {
                    index: (i + 1) / 2,
                    role: x.role ?? "",
                    before: l.rows[i - 1].outcome,
                    after: x.outcome,
                    cost: x.cost,
                    duration: x.duration,
                  },
                ]
              : [],
          )
          .slice(-50),
        faults: l.faults.length,
      }));
    return {
      status: !enabled
        ? "disabled"
        : s.paused
          ? "paused"
          : rulesError || s.error
            ? "degraded"
            : scanning
              ? "polling"
              : "running",
      at,
      seq: s.seq,
      frozen: s.frozen,
      scan: scan ? { ...scan } : null,
      feeds: Object.entries(s.feeds).map(([name, f]) => ({ name, ...f })),
      error: rulesError || s.error || s.replayError || "",
      exclusionRuleCount: enabled && !rulesError ? rules.count : undefined,
      exclusions: prs
        .filter((p) => p.assigned && p.exclusion && p.state === "OPEN" && excludedBy(p))
        .map((p) => ({
          repo: p.repo,
          number: p.number,
          rule: p.exclusion.slice(0, 200),
        })),
      alerts: unread.length,
      queued: queue.length,
      recommendation: recommendation?.id ?? null,
      delayedAlerts: runs.filter((r) => {
        const a = get("alert", r.id);
        return a?.status === "pending" && at - a.at > 5 * minute;
      }).length,
      performance: [
        ...Map.groupBy(
          reports,
          (r) =>
            r.models +
            " · " +
            r.rubric.slice(0, 8) +
            " " +
            r.bundle.map((v) => v.id.slice(0, 8)).join(" "),
        ),
      ]
        .slice(0, 25)
        .map(([version, group]) => {
          const times = group.map((r) => r.sealed - r.created).sort((a, b) => a - b);
          return {
            version,
            unit: group[0].unit ?? "usd",
            reports: group.length,
            median: times[Math.floor(times.length / 2)],
            meanCost: group.reduce((n, r) => n + r.cost, 0) / group.length,
            onTime: group.filter(
              (r) => !r.late && r.vote !== "human" && r.sealed - r.created <= 20 * minute,
            ).length,
          };
        }),
      oldest: queue.length ? Math.min(...queue.map((r) => r.created)) : 0,
      active: workers.size,
      rows,
      next: visible.length === 50 ? visible.at(-1).seq : 0,
      lessons: lessonRows,
      background: background
        ? {
            kind: background.kind,
            repo: keys.get(background.key)?.repo ?? "",
            number: keys.get(background.key)?.number ?? 0,
            start: background.start,
            stages: background.stages,
            target: background.target,
            cost: background.cost,
          }
        : null,
      spend: ["live", "shadow", "replay"].map((name) => ({
        name,
        spent: s.spent[(unit === "calls" ? "cli:" : "") + name + currencyDay()] ?? 0,
        // Older clients require a numeric limit. Only the flag means uncapped.
        limit: unit === "calls" ? 0 : limits[name],
        uncapped: unit === "calls",
      })),
      outcomes: outcomes.sort((a, b) => b.at - a.at).slice(0, 50),
      waiting: prs
        .filter((p) => p.state === "OPEN" && !p.exclusion && p.draft && p.assigned)
        .map((p) => p.repo + " #" + p.number)
        .slice(0, 50),
      metrics: {
        reports: reports.length,
        abstentions: reports.filter((r) => r.vote === "human").length,
        late: reports.filter((r) => r.late).length,
        verified: verified.length,
        decisions: outcomes.length,
        misses: issues.filter((c) => c.issue === "miss").length,
        blockers: issues.filter((c) => c.human === "changes").length,
        falseAlarms: issues.filter((c) => c.issue === "false").length,
        adjudicated: issues.filter((c) => c.prediction === "changes").length,
        missed: prs.filter((p) => p.closedAt && !p.exclusion && !forPr(p).length).length,
      },
      events: all("event")
        .sort((a, b) => b.seq - a.seq)
        .slice(0, 20)
        .map((e) => ({ seq: e.seq, at: e.at, type: e.type, target: e.target.slice(0, 8) })),
    };
  }
  let polling, sending;
  function tick() {
    if (stopped) return;
    if (!db.healthy()) throw Error("Store offline");
    maintenance();
    if (!enabled || !syncExclusions()) return;
    if (
      !polling &&
      !state().paused &&
      now() >= (state().retry || 0) &&
      (!validated ||
        ["OPEN", "MERGED", "DECLINED"].some((k) => (state().feeds[k]?.next ?? 0) <= now()))
    ) {
      polling = poll().finally(() => {
        polling = null;
      });
    }
    dispatch();
    if (!sending && validated) {
      const pending = all("alert").filter(
        (a) => a.status === "pending" && (!a.next || a.next <= now()),
      );
      if (pending.length)
        sending = (async () => {
          for (const a of pending) await delivery(a.id);
        })().finally(() => {
          sending = null;
        });
    }
    if (background && now() - background.start > workTime) background.controller.abort();
    if (!scanning) backgroundWork();
  }
  return {
    evidenceChanged() {
      background?.controller.abort();
      commit(() => {
        const latest = labels();
        for (const l of all("lesson")) {
          if (!l.corpus) continue;
          const digest = hash(
            latest.filter(
              (x) => x.group === l.group && (x.role !== "source" || x.event === l.event),
            ),
          );
          if (l.corpus === digest) continue;
          if (l.status === "active") revert(db, l, now(), "Evaluation evidence changed");
          else if (
            l.status === "testing" ||
            (l.status === "rejected" && l.reason !== "Evidence changed")
          )
            put("lesson", l.id, {
              ...l,
              status: "waiting",
              reason: "Evidence changed",
              signature: "",
              rows: [],
            });
        }
        set({ nextReplay: 0 });
      });
    },
    poll,
    dispatch,
    delivery,
    checkSaved,
    setWorkerModels,
    reveal,
    command,
    view,
    tick,
    backgroundWork,
    drain: () =>
      Promise.all([
        polling,
        sending,
        rechecking,
        background?.done,
        ...lookups.values(),
        ...[...workers.values()].map((w) => w.done),
      ]),
    stop({ disable = false } = {}) {
      stopped = true;
      resetValidation();
      for (const id of workers.keys()) {
        const r = get("run", id);
        if (r?.status === "working")
          update(r, {
            status: "queued",
            generation: r.generation + 1,
            // Explicitly disabled work can stay off indefinitely. A service restart keeps its budget.
            ...(disable ? { deadline: 0, started: 0, attempt: 0 } : {}),
            due: now(),
            worker: "",
            stages: blank(),
          });
      }
      background?.controller.abort();
      for (const w of workers.values()) w.controller.abort();
    },
  };
}
