import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";
import { hash } from "./store.mjs";

const api = "https://api.bitbucket.org/2.0";
const repoName = /^[\w][\w.-]{0,99}\/[\w][\w.-]{0,99}$/;
const sha = /^[0-9a-f]{12,64}$/i;
const account = (user) => user?.account_id || user?.uuid;
const vote = (p) =>
  p?.state === "changes_requested"
    ? "changes"
    : p?.approved || p?.state === "approved"
      ? "approve"
      : "";
export class ReadError extends Error {
  constructor(reason, delay = 0) {
    super(reason);
    this.delay = delay;
  }
}
function requireData(ok) {
  if (!ok) throw new ReadError("Incomplete Bitbucket response");
}

export function activity(rows) {
  const events = [];
  for (const row of rows) {
    const tag = [
      "approval",
      "changes_requested",
      "changes_request_removed",
      "unapproval",
      "comment",
      "update",
    ].find((k) => row[k]);
    if (!tag) continue;
    const item = row[tag];
    const at = Date.parse(item.date || item.created_on);
    if (!Number.isFinite(at)) continue;
    const kind =
      {
        approval: "approve",
        changes_requested: "changes",
        changes_request_removed: "withdraw",
        unapproval: "withdraw",
      }[tag] ?? tag;
    // A PR head on the enclosing activity is not the revision a reviewer inspected.
    const reviewed = item.reviewed_commit?.hash ?? item.commit?.hash;
    const e = {
      kind,
      at,
      actor: account(item.user ?? item.author) ?? "",
      bot: (item.user ?? item.author)?.type !== "user",
      commit: sha.test(reviewed) ? reviewed : null,
      updatedHead: tag === "update" ? item.source?.commit?.hash : null,
      path: item.inline?.path ?? "",
      line: item.inline?.to ?? item.inline?.from ?? 0,
      text: String(item.content?.raw ?? item.reason ?? "").slice(0, 2500),
      deleted: !!item.deleted,
      sourceId: String(item.id ?? ""),
      edited: item.updated_on ?? "",
    };
    events.push({ ...e, id: hash(e) });
  }
  return events.sort((a, b) => a.at - b.at);
}

export async function queryTwg(args, text = false, signal) {
  signal?.throwIfAborted();
  const { stdout } = await NodeUtil.promisify(NodeChildProcess.execFile)(
    process.env.TWG_BIN || "twg",
    args,
    {
      signal,
      timeout: args.includes("whoami") ? 8000 : 30000,
      maxBuffer: 8_000_000,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        USER: process.env.USER,
        LOGNAME: process.env.LOGNAME,
        LANG: process.env.LANG,
      },
    },
  );
  return text ? stdout : JSON.parse(stdout);
}

// Only fixed read commands are exposed. No PR content is interpreted as a command.
export async function twgAccount(query = queryTwg) {
  const answer = await query([
    "--mode",
    "agent",
    "whoami",
    "-o",
    "json",
    "--output-summary",
    "none",
  ]);
  const id = answer?.data?.accountId;
  requireData(!answer?.error && typeof id === "string" && id.length > 0);
  return id;
}

function cliReads(query) {
  const read = async (ref, operation, extra = [], text = false) => {
    const result = await query(
      [
        "--mode",
        "agent",
        "bitbucket",
        "pull-requests",
        operation,
        String(ref.number),
        "--repo",
        ref.repo,
        ...extra,
        ...(text ? ["-o", "text"] : ["-o", "json", "--output-summary", "none"]),
      ],
      text,
    );
    requireData(result !== null && result !== undefined && !result.error);
    return result.data ?? result;
  };
  const limited = async (ref, kind, max) => {
    const rows = await read(ref, kind, [
      "--limit",
      String(max),
      ...(kind === "activity" ? ["--strict"] : []),
    ]);
    requireData(Array.isArray(rows) && rows.length < max);
    return rows;
  };
  return {
    get: (ref) => read(ref, "get"),
    async diff(ref) {
      const output = await read(ref, "diff", [], true);
      const offset = output.search(/^diff --git /m);
      requireData(offset >= 0);
      return output.slice(offset);
    },
    history: (ref) => limited(ref, "activity", 1000),
    stats: (ref) => limited(ref, "diffstat", 1000),
    async file(pr, path, limit) {
      requireData(!path.startsWith("-") && !path.includes("\0"));
      const v = await query([
        "--mode",
        "agent",
        "bitbucket",
        "repo",
        "file",
        path,
        "--repo",
        pr.repo,
        "--ref",
        pr.head,
        "-o",
        "json",
        "--output-summary",
        "none",
      ]);
      const file = v.data ?? v;
      requireData(
        !v.error &&
          file.path === path &&
          file.ref === pr.head &&
          typeof file.content === "string" &&
          Buffer.byteLength(file.content) <= limit,
      );
      return file.content;
    },
  };
}

// Keep complete source lines and label omitted ranges. The full diff is supplied
// separately, so even long hunks only need context at their boundaries.
function excerpts(body, path, diff, limit) {
  const lines = body.split("\n");
  const anchors = new Set();
  let current = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) current = line.endsWith(" b/" + path);
    if (!current) continue;
    const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!match) continue;
    const start = Math.max(0, Number(match[1]) - 1);
    if (start >= lines.length) continue;
    anchors.add(start);
    anchors.add(Math.min(lines.length - 1, start + Math.max(1, Number(match[2] ?? 1)) - 1));
  }
  if (!anchors.size) return "";
  let low = 0,
    high = lines.length,
    best = "";
  while (low <= high) {
    const radius = Math.floor((low + high) / 2);
    const ranges = [];
    for (const anchor of anchors) {
      const start = Math.max(0, anchor - radius);
      const end = Math.min(lines.length, anchor + radius + 1);
      const last = ranges.at(-1);
      if (last && start <= last.end) last.end = Math.max(last.end, end);
      else ranges.push({ start, end });
    }
    const text = ranges
      .map(
        ({ start, end }) =>
          `[Excerpt lines ${start + 1}-${end} of ${lines.length}]\n` +
          lines.slice(start, end).join("\n"),
      )
      .join("\n");
    if (Buffer.byteLength(text) <= limit) {
      best = text;
      low = radius + 1;
    } else high = radius - 1;
  }
  return best;
}

export function bitbucket({
  owner,
  authorization,
  request = fetch,
  signal,
  query = (args, text) => queryTwg(args, text, signal),
  useCli = false,
  contexts = {},
}) {
  const cli = useCli ? cliReads(query) : null;
  let cooldown = 0;
  async function read(path, raw = false, limit = 4_000_000) {
    const url = new URL(path.startsWith("/") ? api + path : path);
    requireData(url.origin === "https://api.bitbucket.org" && url.pathname.startsWith("/2.0/"));
    if (cooldown > Date.now()) throw new ReadError("Bitbucket cooling down", cooldown - Date.now());
    const r = await request(url, {
      method: "GET",
      redirect: "error",
      headers: { authorization },
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(25_000)])
        : AbortSignal.timeout(25_000),
    });
    if (!r.ok) {
      if ([401, 403, 404].includes(r.status)) throw new ReadError("Access unavailable");
      if (r.status === 429) {
        const retry = r.headers.get("retry-after");
        cooldown =
          Date.now() + Math.max(60000, Number(retry) * 1000 || Date.parse(retry) - Date.now() || 0);
        throw new ReadError("Bitbucket rate limit", cooldown - Date.now());
      }
      throw new ReadError("Bitbucket read failed");
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of r.body) {
      if ((size += chunk.length) > limit) throw new ReadError("Input exceeds snapshot limit");
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString();
    return raw ? text : JSON.parse(text);
  }
  async function pages(path) {
    const seen = new Set(),
      result = [];
    let next = api + path;
    while (next) {
      requireData(
        !seen.has(next) &&
          seen.size < 500 &&
          new URL(next).pathname === new URL(api + path).pathname,
      );
      seen.add(next);
      const page = await read(next);
      requireData(Array.isArray(page.values));
      result.push(...page.values);
      next = page.next;
      if (!next && Number.isInteger(page.size)) requireData(result.length >= page.size);
    }
    return result;
  }
  async function discover(state, since) {
    // The personal reviewer query has a limit but no page cursor. Re-read the whole
    // window on expansion so a changing result order cannot mix two snapshots.
    for (const limit of [250, 500, 1000]) {
      const res = await query([
        "--mode",
        "agent",
        "pull-requests",
        "query",
        "--scope",
        "me",
        "--role",
        "reviewer",
        "--state",
        state.toLowerCase(),
        "--limit",
        String(limit),
        ...(state === "OPEN" ? [] : ["--updated-since", new Date(since).toISOString()]),
        "-o",
        "json",
        "--output-summary",
        "none",
      ]);
      const values = res?.data?.pullRequests;
      const page = res?.data?.page;
      requireData(!res?.error && Array.isArray(values));
      for (const count of [page?.returned, res.meta?.returnedCount]) {
        if (count !== undefined && count !== null) requireData(count === values.length);
      }
      // Graph counts can include rows TWG drops during hydration. Date-filtered
      // queries can have null hasMore, so a full window still needs expansion.
      const more = [page?.hasMore, res.meta?.hasMore];
      const capacity = page?.limit ?? limit;
      requireData(
        more.every((flag) => flag === undefined || flag === null || typeof flag === "boolean"),
      );
      requireData(Number.isSafeInteger(capacity) && capacity > 0);
      if (
        more.includes(true) ||
        (!more.includes(false) && values.length >= Math.min(capacity, limit))
      )
        continue;
      const refs = new Map();
      for (const row of values) {
        if (typeof row?.url !== "string") continue;
        const match =
          /^https:\/\/bitbucket\.org\/([\w.-]+\/[\w.-]+)\/pull-requests\/([1-9]\d{0,9})$/.exec(
            row.url,
          );
        if (!match || !repoName.test(match[1])) continue;
        refs.set(row.url, { repo: match[1], number: Number(match[2]) });
      }
      return [...refs.values()];
    }
    throw new ReadError("Incomplete reviewer feed at TWG result limit");
  }
  function root({ repo, number }) {
    requireData(repoName.test(repo) && Number.isSafeInteger(number) && number > 0);
    return "/repositories/" + repo + "/pullrequests/" + number;
  }
  async function detail(ref, excluded = () => false) {
    const path = root(ref);
    const v = cli ? await cli.get(ref) : await read(path);
    const repo = v.destination?.repository;
    requireData(
      repo?.uuid &&
        repo.full_name === ref.repo &&
        v.id === ref.number &&
        (!ref.key || ref.key === repo.uuid + "#" + v.id),
    );
    const author = account(v.author);
    requireData(
      author &&
        Array.isArray(v.reviewers) &&
        Array.isArray(v.participants) &&
        ["OPEN", "MERGED", "DECLINED", "SUPERSEDED"].includes(v.state),
    );
    const head = v.source?.commit?.hash,
      destination = v.destination?.commit?.hash,
      branch = v.destination?.branch?.name;
    requireData(sha.test(head) && sha.test(destination) && branch);
    const description = String(v.description ?? ""),
      title = String(v.title);
    const context = hash([
      title,
      description,
      branch,
      v.source?.branch?.name,
      contexts[ref.repo] ?? [],
    ]);
    const assigned = author !== owner && v.reviewers.some((x) => account(x) === owner);
    const metadata = {
      repo: ref.repo,
      number: v.id,
      key: repo.uuid + "#" + v.id,
      title,
      author,
      authorName: v.author?.display_name ?? null,
      sourceBranch: v.source?.branch?.name ?? null,
      assigned,
      state: v.state,
      draft: v.draft === true,
    };
    // Authorization and assignment come from Bitbucket. Exclusions need no diff.
    if (excluded(metadata)) return { ...metadata, skippedHead: head, context, destination };
    // An unassigned or draft PR can observe a new destination without comparing it.
    const compared =
      ref.assigned && !ref.draft && ref.state === "OPEN" && ref.destination === destination;
    let comparison = ref.head === head ? ref.comparison : undefined;
    let base;
    if (cli && assigned && v.state === "OPEN" && !v.draft) {
      // TWG exposes the PR diff, not a merge-base endpoint. Pin its digest when either ref moves.
      if (!comparison || !compared) comparison = hash(await cli.diff(ref));
    } else if (assigned && v.state === "OPEN" && !v.draft) {
      comparison = undefined;
      base = ref.head === head && compared ? ref.base : undefined;
      if (!base)
        base = (
          await read("/repositories/" + ref.repo + "/merge-base/" + head + ".." + destination)
        ).hash;
      requireData(sha.test(base));
    }
    const participants = v.participants
      .map((p) => ({
        actor: account(p.user),
        kind: vote(p),
        at: Date.parse(p.participated_on) || 0,
      }))
      .filter((p) => p.actor && p.kind);
    return {
      ...metadata,
      description,
      head,
      destination,
      branch,
      context,
      base: base ?? (ref.head === head ? ref.base : null),
      comparison,
      version: hash([head, comparison ?? base ?? (ref.head === head ? ref.base : null), context]),
      participants,
      updated: Date.parse(v.updated_on) || 0,
    };
  }
  async function snapshot(pr) {
    const root = "/repositories/" + pr.repo;
    const span = pr.head + ".." + pr.destination;
    try {
      const base = cli ? null : (pr.base ?? (await read(root + "/merge-base/" + span)).hash);
      requireData(cli || sha.test(base));
      const spec = pr.head + ".." + base;
      const diff = cli ? await cli.diff(pr) : await read(root + "/diff/" + spec, true, 240_000);
      if (cli) requireData(hash(diff) === pr.comparison);
      if (Buffer.byteLength(diff) > 240_000) throw new ReadError("Input exceeds snapshot limit");
      const stats = cli
        ? await cli.stats(pr)
        : await pages(root + "/diffstat/" + spec + "?pagelen=100");
      const paths = stats.map((x) => x.new?.path ?? x.old?.path);
      const changed = diff
        .split("\n")
        .filter(
          (line) =>
            /^[+-]/.test(line) &&
            !/^(\+\+\+ b\/|--- a\/|\+\+\+ \/dev\/null|--- \/dev\/null)/.test(line),
        ).length;
      let incomplete =
        !paths.length ||
        paths.some((p) => typeof p !== "string") ||
        (diff.match(/^diff --git /gm) ?? []).length !== paths.length ||
        changed !== stats.reduce((n, s) => n + s.lines_added + s.lines_removed, 0) ||
        /^(?:Binary files |GIT binary patch|.*diff (?:is )?truncated)/im.test(diff);
      const files = Object.create(null);
      const required = contexts[pr.repo] ?? [];
      const go = stats
        .map((s) => s.new?.path)
        .filter((p) => typeof p === "string" && p.endsWith(".go"));
      const tests = go
        .filter((p) => !p.endsWith("_test.go"))
        .map((p) => p.replace(/\.go$/, "_test.go"));
      const requested = new Set();
      let remaining = 80_000;
      for (const [kind, group] of [
        ["required", required],
        ["changed", go],
        ["test", tests],
      ]) {
        const candidates = [];
        for (const path of group) {
          if (!remaining || requested.size >= 8) break;
          if (
            requested.has(path) ||
            !path ||
            path.split("/").some((p) => p === ".." || p === "." || !p)
          )
            continue;
          requested.add(path);
          const limit = kind === "changed" ? 240_000 : remaining;
          try {
            const body = cli
              ? await cli.file(pr, path, limit)
              : await read(
                  root +
                    "/src/" +
                    pr.head +
                    "/" +
                    path.split("/").map(encodeURIComponent).join("/"),
                  true,
                  limit,
                );
            if (kind === "changed") candidates.push({ path, body, bytes: Buffer.byteLength(body) });
            else {
              files[path] = body;
              remaining -= Buffer.byteLength(body);
            }
          } catch (e) {
            if (
              signal?.aborted ||
              (!cli && !(e instanceof ReadError)) ||
              e.delay ||
              kind === "required"
            )
              throw e;
          }
        }
        // Small changed files fit whole. Divide the rest among larger files
        // before spending any of the allowance on inferred test companions.
        candidates.sort((a, b) => a.bytes - b.bytes);
        for (const [i, { path, body, bytes }] of candidates.entries()) {
          const share = Math.floor(remaining / (candidates.length - i));
          const content = bytes <= share ? body : excerpts(body, path, diff, share);
          if (!content && bytes) continue;
          files[path] = content;
          remaining -= Buffer.byteLength(content);
        }
      }
      if (required.some((path) => !(path in files))) incomplete = true;
      return {
        repo: pr.repo,
        head: pr.head,
        branch: pr.branch,
        base,
        destination: pr.destination,
        title: pr.title,
        description: pr.description,
        paths,
        diff,
        files,
        digest: hash([base, diff, files, pr.context]),
        gap: incomplete ? "Incomplete or binary diff" : "",
      };
    } catch (e) {
      if (e instanceof ReadError && e.message === "Input exceeds snapshot limit")
        return { repo: pr.repo, head: pr.head, paths: [], gap: e.message };
      throw e;
    }
  }
  return {
    discover,
    detail,
    snapshot,
    async identity() {
      const id = cli ? await twgAccount(query) : account(await read("/user"));
      if (id !== owner) throw new ReadError("Account mismatch");
    },
    async history(ref) {
      const path = root(ref);
      return activity(cli ? await cli.history(ref) : await pages(path + "/activity?pagelen=100"));
    },
  };
}
