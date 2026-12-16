import * as Schema from "effect/Schema";
import { MyWorkPullRequestRef } from "./myWork.ts";

const N = Schema.Number;
const S = Schema.String;
const B = Schema.Boolean;
const id = S.check(Schema.isPattern(/^[a-zA-Z0-9-]{1,80}$/));
const stages = Schema.Struct({ codex: S, claude: S });
export const ReviewFactoryModelId = S.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/));
const workerModels = Schema.Struct({ codex: ReviewFactoryModelId, claude: ReviewFactoryModelId });
export type ReviewFactoryModels = typeof workerModels.Type;
const strings = Schema.Array(S);
const repo = S.check(Schema.isPattern(/^[\w][\w.-]{0,99}\/[\w][\w.-]{0,99}$/));
const row = Schema.Struct({
  id,
  repo,
  number: N,
  title: S,
  author: Schema.optionalKey(S),
  head: S,
  worker: S,
  status: S,
  stages,
  started: N,
  created: N,
  finished: N,
  heartbeat: N,
  deadline: N,
  attempt: N,
  tokens: N,
  cost: N,
  unit: Schema.optionalKey(S),
  error: S,
  muted: B,
  excluded: Schema.optionalKey(B),
  paused: B,
  stale: B,
  host: S,
  mode: S,
  canRun: B,
  hasReport: B,
  alert: S,
  version: S,
  rules: strings,
  reverted: B,
  models: S,
  late: B,
  // Absent from an older coordinator, which lists every run of a pull request.
  latest: Schema.optionalKey(B),
  latestReport: Schema.optionalKey(B),
});
export type ReviewFactoryRun = typeof row.Type;
const board = Schema.Struct({
  mode: Schema.optionalKey(Schema.Literals(["api", "cli"])),
  workerModels: Schema.optionalKey(workerModels),
  switching: Schema.optionalKey(B),
  recommendation: Schema.optionalKey(Schema.NullOr(id)),
  savedCheck: Schema.optionalKey(Schema.Literals(["paused", "unavailable"])),
  status: S,
  at: N,
  seq: N,
  frozen: B,
  scan: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ feed: S, repo: S, number: N, checked: N, total: N })),
  ),
  feeds: Schema.Array(Schema.Struct({ name: S, ok: N, error: S, count: N, attempt: N, next: N })),
  error: S,
  exclusionRuleCount: Schema.optionalKey(N),
  exclusions: Schema.optionalKey(Schema.Array(Schema.Struct({ repo, number: N, rule: S }))),
  alerts: N,
  queued: N,
  delayedAlerts: Schema.optionalKey(N),
  performance: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        version: S,
        reports: N,
        median: N,
        meanCost: N,
        onTime: N,
        unit: Schema.optionalKey(S),
      }),
    ),
  ),
  oldest: N,
  active: N,
  rows: Schema.Array(row),
  next: N,
  waiting: strings,
  background: Schema.NullOr(
    Schema.Struct({
      kind: S,
      start: N,
      stages,
      target: S,
      cost: N,
      repo: Schema.optionalKey(S),
      number: Schema.optionalKey(N),
    }),
  ),
  spend: Schema.Array(
    Schema.Struct({ name: S, spent: N, limit: N, uncapped: Schema.optionalKey(B) }),
  ),
  outcomes: Schema.Array(
    Schema.Struct({
      event: S,
      actor: S,
      at: N,
      human: S,
      head: Schema.optionalKey(S),
      quality: S,
      run: S,
      prediction: S,
      reason: S,
      influenced: B,
      outcome: S,
      repo,
      number: N,
      issue: Schema.optionalKey(S),
      evidence: Schema.optionalKey(S),
    }),
  ),
  lessons: Schema.Array(
    Schema.Struct({
      id,
      repo,
      path: S,
      text: S,
      status: S,
      reason: S,
      total: N,
      completed: N,
      source: S,
      observed: N,
      parent: strings,
      results: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({ index: N, role: S, before: S, after: S, cost: N, duration: N }),
        ),
      ),
      faults: N,
    }),
  ),
  metrics: Schema.Struct({
    reports: N,
    abstentions: N,
    late: N,
    verified: N,
    decisions: N,
    misses: N,
    blockers: N,
    falseAlarms: N,
    adjudicated: N,
    missed: N,
  }),
  events: Schema.Array(Schema.Struct({ seq: N, at: N, type: S, target: S })),
});
export type ReviewFactoryBoard = typeof board.Type;
export const ReviewFactoryView = Schema.NullOr(board);
export const ReviewFactoryQuery = Schema.Struct({
  pullRequest: Schema.optionalKey(MyWorkPullRequestRef),
  focus: Schema.optionalKey(id),
  cursor: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export const ReviewFactoryCommand = Schema.Struct({
  requestId: id,
  workerModels: Schema.optionalKey(workerModels),
  target: S.check(Schema.isMaxLength(80)),
  version: Schema.Int,
  action: Schema.Literals([
    "enable",
    "disable",
    "setModels",
    "pause",
    "resume",
    "freeze",
    "unfreeze",
    "stopRepo",
    "startRepo",
    "cancel",
    "rerun",
    "recheck",
    "mute",
    "unmute",
    "revert",
  ]),
});
export type ReviewFactoryCommand = typeof ReviewFactoryCommand.Type;
export const ReviewFactoryAck = Schema.Literals(["ok", "conflict", "unavailable", "setup"]);
export const ReviewFactoryReveal = Schema.Struct({
  id,
  pullRequest: Schema.optionalKey(MyWorkPullRequestRef),
});
const Finding = Schema.Struct({
  path: S,
  line: N,
  category: S,
  severity: S,
  trigger: S,
  behavior: S,
  impact: S,
  evidence: S,
  fix: S,
  verify: S,
});
const Initial = Schema.Struct({
  vote: S,
  coverage: S,
  gaps: strings,
  findings: Schema.Array(Finding),
});
const Challenge = Schema.Struct({
  gaps: strings,
  checks: Schema.Array(Schema.Struct({ id: S, status: S, reason: S })),
});
const Answer = Schema.Struct({
  vote: S,
  reason: S,
  items: Schema.Array(Schema.Struct({ id: S, status: S, reason: S })),
});
const report = Schema.Struct({
  vote: S,
  summary: S,
  retained: Schema.Array(Finding),
  disputes: Schema.Array(Finding),
  initial: Schema.Struct({
    codex: Schema.optionalKey(Initial),
    claude: Schema.optionalKey(Initial),
  }),
  checks: Schema.Struct({
    codex: Schema.optionalKey(Challenge),
    claude: Schema.optionalKey(Challenge),
  }),
  // Present only when the reviewers had open points to settle with each other.
  discussion: Schema.optionalKey(
    Schema.Struct({
      points: Schema.Array(Schema.Struct({ id: S, kind: S, by: S, text: S, outcome: S })),
      rounds: Schema.Array(Schema.Struct({ codex: Answer, claude: Answer })),
    }),
  ),
  drafts: Schema.Array(
    Schema.Struct({ signoff: Schema.Struct({ confirm: B, objections: strings }) }),
  ),
  delta: Schema.NullOr(
    Schema.Struct({ previous: S, carried: strings, added: strings, absent: strings }),
  ),
});
export const ReviewFactoryDetail = Schema.Union([
  Schema.Struct({ status: Schema.Literal("unavailable") }),
  Schema.Struct({ status: Schema.Literals(["current", "stale"]), report }),
]);
export type ReviewFactoryDetail = typeof ReviewFactoryDetail.Type;
