import * as NodeSqlite from "node:sqlite";
import * as NodeCrypto from "node:crypto";

export const hash = (value) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const day = 86_400_000;

export function openStore(path, key, owner) {
  if (key.length !== 32 || !owner) throw Error("Invalid private store configuration");
  const db = new NodeSqlite.DatabaseSync(path);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000");
  db.exec(
    "CREATE TABLE IF NOT EXISTS records (kind TEXT, id TEXT, body BLOB NOT NULL, PRIMARY KEY(kind,id)) WITHOUT ROWID",
  );
  // Enforce one live prediction per occurrence even across a restart. Do not index PR text.
  db.exec(
    "CREATE TABLE IF NOT EXISTS live_revisions (revision TEXT PRIMARY KEY, run TEXT UNIQUE NOT NULL) WITHOUT ROWID",
  );
  const bindRevision = db.prepare(
    "INSERT INTO live_revisions VALUES (?, ?) ON CONFLICT(revision) DO UPDATE SET run=excluded.run WHERE live_revisions.run=excluded.run",
  );
  const unbindRevision = db.prepare("DELETE FROM live_revisions WHERE run=?");
  function bind(run) {
    const revision = hash([owner, run.key, run.occurrence]);
    if (!bindRevision.run(revision, run.id).changes) throw Error("Live revision already scheduled");
  }
  const read = db.prepare("SELECT body FROM records WHERE kind=? AND id=?");
  const write = db.prepare("INSERT OR REPLACE INTO records VALUES (?,?,?)");
  const remove = db.prepare("DELETE FROM records WHERE kind=? AND id=?");
  const decode = (kind, id, buf) => {
    const cipher = NodeCrypto.createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
    cipher.setAAD(Buffer.from(JSON.stringify([owner, kind, id])));
    cipher.setAuthTag(buf.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(buf.subarray(28)), cipher.final()]).toString());
  };
  const tables = {};
  for (const { kind, id, body } of db
    .prepare("SELECT * FROM records WHERE kind NOT IN ('snapshot','report','pass')")
    .iterate()) {
    (tables[kind] ??= new Map()).set(id, decode(kind, id, body));
  }
  const table = (kind) => (tables[kind] ??= new Map());
  for (const run of table("run").values()) if (run.mode === "live") bind(run);
  const lazy = (kind) => ["snapshot", "report", "pass"].includes(kind);
  const get = (kind, id) => {
    if (!lazy(kind)) return table(kind).get(id);
    const record = read.get(kind, id);
    return record && decode(kind, id, record.body);
  };
  const put = (kind, id, value) => {
    if (kind === "run" && value.mode === "live" && !table(kind).has(id)) bind(value);
    const iv = NodeCrypto.randomBytes(12);
    const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(JSON.stringify([owner, kind, id])));
    const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    write.run(kind, id, Buffer.concat([iv, cipher.getAuthTag(), data]));
    if (!lazy(kind)) table(kind).set(id, value);
    return value;
  };
  const del = (kind, id) => {
    if (kind === "run") unbindRevision.run(id);
    remove.run(kind, id);
    table(kind).delete(id);
  };
  // Every transition is synchronous. Do not continue with an in-memory projection after a failed write.
  let broken = false;
  const commit = (fn) => {
    if (broken) throw Error("Store offline");
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      if (result?.then) throw Error("Asynchronous transaction");
      db.exec("COMMIT");
      return result;
    } catch (error) {
      broken = true;
      db.exec("ROLLBACK");
      throw error;
    }
  };
  const all = (kind) => Array.from(table(kind).values());
  if (!get("system", "state"))
    put("system", "state", {
      seq: 0,
      paused: false,
      frozen: false,
      pausedRepos: [],
      feeds: {},
      spent: {},
      created: Date.now(),
    });
  const state = () => get("system", "state");
  const set = (patch) => put("system", "state", { ...state(), ...patch });
  const event = (at, type, target = "") => {
    const seq = state().seq + 1;
    set({ seq });
    put("event", String(seq), { seq, at, type, target });
    if (seq > 5000) del("event", String(seq - 5000));
    return seq;
  };
  return {
    get,
    put,
    del,
    all,
    commit,
    state,
    set,
    event,
    close: () => db.close(),
    healthy: () => !broken,
    backup: (file) => db.prepare("VACUUM INTO ?").run(file),
  };
}
