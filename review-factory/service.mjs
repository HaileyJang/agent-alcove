import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";
import { stripJsonExtensions } from "../packages/shared/src/stripJsonExtensions.ts";
import { cliChecks, cliInference, cliModels, runCli, validCliModels } from "./cli.mjs";
import { openStore, day } from "./store.mjs";
import { coordinator } from "./coordinator.mjs";
import { bitbucket } from "./bitbucket.mjs";
import { ChecklistProblem, inference, providers, readChecklists, useChecklists } from "./pair.mjs";

export function bridge(factory, ownerSessions = []) {
  return NodeHttp.createServer(async (req, res) => {
    const send = (data) => res.end(JSON.stringify(data));
    try {
      if (req.method !== "POST" || req.url !== "/factory") return send(null);
      let text = "";
      for await (const chunk of req) {
        text += chunk;
        if (text.length > 4096) return send(null);
      }
      const { session, subject, op, input } = JSON.parse(text);
      if (subject !== "desktop-bootstrap" && (!session || !ownerSessions.includes(session)))
        return send(null);
      if (op === "view") {
        const { cursor, focus, pullRequest } = input;
        const savedCheck = pullRequest ? await factory.checkSaved(pullRequest) : undefined;
        return send({ ...factory.view(cursor, focus, pullRequest), savedCheck });
      }
      if (op === "reveal") return send(await factory.reveal(input.id, input.pullRequest));
      if (op === "command") return send(await factory.command(input));
      send(null);
    } catch {
      send(null);
    }
  });
}
function privateFile(file) {
  const stat = NodeFS.statSync(file);
  if (stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error("Expected private file or directory");
}
function settings(root) {
  const path = NodePath.join(root, "service.env");

  privateFile(path);
  const raw = NodeFS.readFileSync(path, "utf8");
  const env = NodeUtil.parseEnv(raw);
  const sessions = JSON.parse(env.OWNER_SESSIONS || "[]");
  if (!Array.isArray(sessions) || sessions.some((id) => typeof id !== "string" || !id))
    throw Error("Invalid owner sessions");
  const mode = env.MODE || (env.CODEX_INPUT_PER_MILLION ? "api" : "cli");
  if (!["cli", "api"].includes(mode)) throw Error("Unknown review mode");
  return { env, mode, path, raw, sessions };
}

function configuredModels(env) {
  return {
    codex: env.CODEX_MODEL || cliModels.codex,
    claude: env.CLAUDE_MODEL || cliModels.claude,
  };
}

function writeSettings(config, fields) {
  const { path, raw } = config;
  if (NodeFS.readFileSync(path, "utf8") !== raw) throw Error("Settings changed");
  let content = raw;
  for (const [k, value] of Object.entries(fields)) {
    const line = new RegExp("^\\s*(?:export\\s+)?" + k + "\\s*=.*$", "gm");
    content = content.replace(line, "").trimEnd() + "\n" + k + "=" + value + "\n";
  }
  const temp = path + "." + NodeCrypto.randomUUID();
  NodeFS.writeFileSync(temp, content, { mode: 0o600, flag: "wx", flush: true });
  NodeFS.renameSync(temp, path);
}

function persist(config, enabled, owner) {
  const fields = { LIVE: enabled ? "yes" : "no" };
  if (owner && !config.env.BITBUCKET_ACCOUNT_ID) fields.BITBUCKET_ACCOUNT_ID = owner;
  writeSettings(config, fields);
}

function secret(name) {
  const fromEnv = process.env["ALCOVE_" + name];
  if (fromEnv) return fromEnv;
  const secret = NodeChildProcess.execFileSync(
    "/usr/bin/security",
    ["find-generic-password", "-s", "alcove-review-factory", "-a", name, "-w"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 },
  ).trim();
  if (!secret) throw Error("Missing private setting");
  return secret;
}

function storageKey(root) {
  let hex;
  try {
    hex = secret("STORE_KEY_HEX");
  } catch {
    // Never replace an existing database key. Pass new key material via stdin only.
    if (NodeFS.existsSync(NodePath.join(root, "private.sqlite")))
      throw Error("Storage unavailable");
    const value = NodeCrypto.randomBytes(32).toString("hex");
    NodeChildProcess.execFileSync("/usr/bin/security", ["-i"], {
      input: "add-generic-password -s alcove-review-factory -a STORE_KEY_HEX -w " + value + "\n",
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 5000,
    });
    hex = secret("STORE_KEY_HEX");
    if (hex !== value) throw Error("Storage unavailable");
  }
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw Error("Invalid storage key");
  return Buffer.from(hex, "hex");
}

async function config(
  root,
  settings,
  { checks = cliChecks, keyFor = storageKey, runCli: run = runCli },
) {
  const { env, mode } = settings;
  const trusted = JSON.parse(env.TRUSTED_REVIEWERS || "{}"),
    contexts = JSON.parse(env.CONTEXT_PATHS || "{}");
  for (const values of [...Object.values(trusted), ...Object.values(contexts)])
    if (!Array.isArray(values) || values.some((x) => typeof x !== "string" || !x))
      throw Error("Invalid repository settings");
  if (mode === "cli") {
    const paths = { codex: env.CODEX_BIN, claude: env.CLAUDE_BIN };
    if (Object.values(paths).some((path) => path && !NodePath.isAbsolute(path)))
      return { problem: "Use absolute paths for CODEX_BIN and CLAUDE_BIN or leave them empty." };
    const runner = (who, ...args) => run(paths[who] || who, ...args);
    const { owner, problems } = await checks(runner);
    if (problems.length) return { problem: problems.join(" ") };
    if (
      !/^[a-zA-Z0-9:_-]+$/.test(owner) ||
      !owner ||
      (env.BITBUCKET_ACCOUNT_ID && env.BITBUCKET_ACCOUNT_ID !== owner)
    )
      return { problem: "The TWG account does not match the factory owner. Check twg login." };
    const names = configuredModels(env);
    if (!validCliModels(names)) return { problem: "Check the Codex and Claude model IDs." };
    let key;
    try {
      key = keyFor(root);
    } catch {
      return {
        problem:
          "Unlock the login Keychain and check access to the existing review factory storage key.",
      };
    }
    return {
      enabled: true,
      owner,
      contexts,
      trusted,
      useCli: true,
      runner,
      names,
      key,
    };
  }
  const required = (name) => {
    if (!env[name]) throw Error("Missing " + name);
    return env[name];
  };
  const rate = (name) => {
    const n = Number(required(name));
    if (!Number.isFinite(n) || n < 0) throw Error("Invalid " + name);
    return n;
  };
  const models = {};
  for (const who of providers) {
    const name = who.toUpperCase();
    models[who] = {
      model: required(name + "_MODEL"),
      key: secret(name + "_API_KEY"),
      inputRate: rate(name + "_INPUT_PER_MILLION"),
      outputRate: rate(name + "_OUTPUT_PER_MILLION"),
    };
    if (
      !models[who].inputRate ||
      !models[who].outputRate ||
      !models[who].model.toLowerCase().includes(who)
    )
      throw Error("Check model and rates");
  }
  const owner = required("BITBUCKET_ACCOUNT_ID");
  const authorization =
    "Basic " +
    Buffer.from(required("BITBUCKET_EMAIL") + ":" + secret("BITBUCKET_READ_TOKEN")).toString(
      "base64",
    );
  const limits = { live: rate("LIVE_USD"), shadow: rate("SHADOW_USD"), replay: rate("REPLAY_USD") };
  const key = Buffer.from(secret("STORE_KEY_HEX"), "hex");
  if (key.length !== 32) throw Error("Expected a 32-byte key");
  return { enabled: true, owner, authorization, contexts, models, trusted, limits, key };
}
// Read the host's saved My work rules even when the desktop is closed. Atomic
// settings replacements can share a timestamp, so also compare the file identity.
function exclusionReader(file, store) {
  let version,
    lines = [];
  return () => {
    const stat = NodeFS.statSync(file, { throwIfNoEntry: false });
    if (!stat) {
      if (store.state().hadSettings) throw Error("Missing My work settings");
      return [];
    }
    const next = [stat.ino, stat.mtimeMs, stat.ctimeMs, stat.size].join(":");
    if (next !== version) {
      const settings = JSON.parse(stripJsonExtensions(NodeFS.readFileSync(file, "utf8")));
      if (!settings || typeof settings !== "object" || Array.isArray(settings))
        throw Error("Invalid My work settings");
      const { myWorkPullRequestExcludes = [] } = settings;
      if (
        !Array.isArray(myWorkPullRequestExcludes) ||
        myWorkPullRequestExcludes.some((line) => typeof line !== "string")
      )
        throw Error("Invalid My work exclusions");
      if (!store.state().hadSettings) store.set({ hadSettings: true });
      lines = myWorkPullRequestExcludes;
      version = next;
    }
    return lines;
  };
}

function runtime(root, c, adapters) {
  const store = c.enabled
    ? openStore(NodePath.join(root, "private.sqlite"), c.key, c.owner)
    : openStore(":memory:", Buffer.alloc(32), "disabled");
  let cases = [],
    lastBackup = 0;
  const reads = new AbortController();
  const factory = coordinator({
    db: store,
    enabled: c.enabled,
    unit: c.useCli ? "calls" : "usd",
    owner: c.owner,
    trusted: c.trusted,
    host: c.enabled ? (adapters.host ?? bitbucket({ ...c, signal: reads.signal })) : null,
    workerModels: c.names,
    models: c.models ? providers.map((w) => c.models[w].model).join(" + ") : "",
    infer: c.enabled
      ? (adapters.infer ?? (c.useCli ? cliInference(c.names, c.runner) : inference(c.models)))
      : null,
    limits: c.limits ?? { live: 0, replay: 0, shadow: 0 },
    labels: () => cases,
    readExclusions: exclusionReader(
      adapters.settingsPath ??
        NodePath.join(
          c.alcoveHome ||
            process.env.AGENT_ALCOVE_HOME ||
            NodePath.join(NodeOS.homedir(), ".agent-alcove"),
          "userdata",
          "settings.json",
        ),
      store,
    ),
  });

  let version = -1;
  const tick = (dispatch = true) => {
    if (c.enabled) {
      const file = NodePath.join(root, "cases.json");
      const mtime = NodeFS.existsSync(file) ? NodeFS.statSync(file).mtimeMs : 0;
      if (mtime !== version) {
        if (mtime) privateFile(file);
        const next = mtime ? JSON.parse(NodeFS.readFileSync(file, "utf8")) : [];
        if (!Array.isArray(next)) throw Error("Invalid cases");
        cases = next;
        factory.evidenceChanged();
        if (version >= 0) store.set({ feeds: {}, nextReplay: 0 });
        version = mtime;
        for (const p of store.all("pr"))
          if (p.closedAt) store.put("pr", p.key, { ...p, rescan: true });
      }
      const today = Math.floor(Date.now() / day);
      if (today !== lastBackup) {
        const file = NodePath.join(root, "backup-" + today + ".sqlite");
        if (!NodeFS.existsSync(file)) store.backup(file);
        for (const name of NodeFS.readdirSync(root)) {
          const match = /^backup-(\d+)\.sqlite$/.exec(name);
          if (match && +match[1] < today - 6) NodeFS.unlinkSync(NodePath.join(root, name));
        }
        lastBackup = today;
      }
    }
    if (dispatch) factory.tick();
  };
  return { factory, store, tick, reads };
}
// The socket stays up while the owner switches the actual polling runtime on or off.
export function controller(root, adapters = {}) {
  let initial,
    problem = "";
  try {
    initial = settings(root);
  } catch {
    // A broken settings file must not grant remote access or hide the problem from the local owner.
    initial = { mode: "cli", env: {}, sessions: [] };
    problem = "Check that the host service.env exists, is private and has valid factory settings.";
  }
  const idle = runtime(root, { enabled: false }, adapters);
  let current = idle,
    mode = initial.mode,
    names = configuredModels(initial.env),
    transition = null,
    closing = false;
  let epoch = NodeCrypto.randomInt(1, 1_000_000_000);
  const pendingReads = new Set();
  const view = (...args) => {
    const board = current.factory.view(...args);
    return {
      ...board,
      seq: epoch + board.seq,
      mode,
      workerModels: mode === "cli" && validCliModels(names) ? names : undefined,
      switching: !!transition,
      error: problem || board.error,
    };
  };
  const close = async (instance, disable = false) => {
    instance.factory.stop({ disable });
    instance.reads.abort();
    await Promise.allSettled([instance.factory.drain(), ...pendingReads]);
    instance.store.close();
  };
  const change = async (enabled, boot) => {
    problem = "";
    let next;
    try {
      if (!enabled) {
        try {
          persist(settings(root), false);
        } catch {
          problem =
            "Polling has stopped. Could not save LIVE=no. Check the private service.env before restarting.";
        }
        const previous = current;
        current = idle;
        epoch = NodeCrypto.randomInt(1, 1_000_000_000);
        if (previous !== idle) await close(previous, true);
        return problem ? "setup" : "ok";
      }
      const s = settings(root);
      mode = s.mode;
      names = configuredModels(s.env);
      const c = await config(root, s, adapters);
      if (c.problem) {
        problem = c.problem;
        return "setup";
      }
      // Checklists become reviewer instructions, so they are read from a private folder only
      // and before any review can start under them.
      try {
        const folder = NodePath.join(root, "checklists");
        if (NodeFS.existsSync(folder)) privateFile(folder);
        useChecklists(readChecklists(folder));
      } catch (error) {
        problem =
          error instanceof ChecklistProblem
            ? error.message
            : "Check that the checklists folder is private and its files can be read.";
        return "setup";
      }
      if (closing) return "unavailable";
      next = runtime(root, { ...c, alcoveHome: s.env.AGENT_ALCOVE_HOME }, adapters);
      if (!boot) next.store.set({ paused: false, retry: 0 });
      // Validate the case file and backup before allowing dispatch.
      next.tick(false);
      if (!boot || !s.env.BITBUCKET_ACCOUNT_ID) persist(s, true, c.owner);
      current = next;
      epoch = NodeCrypto.randomInt(1, 1_000_000_000);
      return "ok";
    } catch {
      if (next) await close(next);
      problem = "Check the host service.env, private storage and Keychain access, then retry.";
      return "setup";
    }
  };
  const switchTo = (enabled, boot = false) => {
    transition = change(enabled, boot)
      .then((answer) => {
        if (boot && answer === "setup") {
          // A failed startup shown as Off must not silently re-enable at the next login.
          try {
            persist(initial, false);
          } catch {
            problem += " Could not save LIVE=no. Check service.env before restarting.";
          }
        }
        return answer;
      })
      .finally(() => {
        transition = null;
        if (!closing && current !== idle) current.tick();
      });
    return transition;
  };
  if (initial.env.LIVE === "yes") switchTo(true, true);
  return {
    view,
    sessions: initial.sessions,
    checkSaved(ref) {
      if (transition || closing || current === idle) return;
      return current.factory.checkSaved(ref);
    },
    async reveal(...args) {
      if (transition || closing || current === idle) return { status: "unavailable" };
      const read = current.factory.reveal(...args);
      pendingReads.add(read);
      try {
        return await read;
      } finally {
        pendingReads.delete(read);
      }
    },
    async command(input) {
      if (closing || transition) return "conflict";
      const { action, version } = input;
      if (action === "setModels") {
        if (mode !== "cli" || version !== view().seq || !validCliModels(input.workerModels))
          return "conflict";
        const { codex, claude } = input.workerModels;
        try {
          const s = settings(root);
          const saved = configuredModels(s.env);
          if (s.mode !== mode || saved.codex !== names.codex || saved.claude !== names.claude)
            return "conflict";
          writeSettings(s, { CODEX_MODEL: codex, CLAUDE_MODEL: claude });
        } catch {
          return "unavailable";
        }
        names = { codex, claude };
        if (current !== idle) current.factory.setWorkerModels(names);
        epoch++;
        return "ok";
      }
      if (action === "enable" || action === "disable") {
        if (version !== view().seq || (action === "enable") !== (current === idle))
          return "conflict";
        return switchTo(action === "enable");
      }
      return current.factory.command({ ...input, version: version - epoch });
    },
    tick() {
      if (!closing && !transition && current !== idle) current.tick();
    },
    async drain() {
      await transition;
      await current.factory.drain();
    },
    async stop() {
      closing = true;
      await transition;
      if (current !== idle) await close(current);
      await close(idle);
    },
  };
}

export function runService(root) {
  process.umask(0o077);
  NodeFS.mkdirSync(root, { recursive: true, mode: 0o700 });
  privateFile(root);
  const lock = new NodeSqlite.DatabaseSync(NodePath.join(root, "leader.sqlite"));
  lock.exec("BEGIN EXCLUSIVE");
  const socket = NodePath.join(root, "control.sock");
  if (NodeFS.existsSync(socket)) NodeFS.unlinkSync(socket);
  const service = controller(root);
  const server = bridge(service, service.sessions);
  server.listen(socket);
  const timer = setInterval(() => service.tick(), 2500);
  const stop = async () => {
    clearInterval(timer);
    await Promise.all([new Promise((resolve) => server.close(resolve)), service.stop()]);
    lock.close();
  };
  return { server, stop };
}
if (import.meta.main) {
  const service = runService(
    process.env.ALCOVE_FACTORY_HOME ||
      NodePath.join(NodeOS.homedir(), ".local", "state", "alcove-review-factory"),
  );
  process.once("SIGTERM", service.stop);
  process.once("SIGINT", service.stop);
}
