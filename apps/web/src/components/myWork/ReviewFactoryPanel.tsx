import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  ReviewFactoryModelId,
} from "@t3tools/contracts";
import type {
  EnvironmentId,
  MyWorkPullRequest,
  MyWorkPullRequestRef,
  ReviewFactoryBoard,
  ReviewFactoryRun,
  ReviewFactoryCommand,
  ReviewFactoryModels,
  ReviewFactoryDetail,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import {
  ActivityIcon,
  BotIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  ExternalLinkIcon,
  LockKeyholeIcon,
  ServerIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useId, useState, useRef } from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "~/components/ui/autocomplete";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { randomUUID } from "~/lib/utils";
import { useEnvironmentProviders } from "~/state/environments";
import { myWorkEnvironment } from "~/state/myWork";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope, useEnvironmentSessionId } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

type Control = (
  action: ReviewFactoryCommand["action"],
  target?: string,
  workerModels?: ReviewFactoryModels,
) => void;
const duration = (ms: number) =>
  ms > 60000
    ? Math.floor(ms / 60000) + "m " + Math.floor((ms / 1000) % 60) + "s"
    : Math.max(0, Math.floor(ms / 1000)) + "s";
const clock = (at: number) => (at ? new Date(at).toLocaleString() : "–");
const pr = (r: ReviewFactoryRun) => r.repo.split("/")[1] + " #" + r.number;
const models = ["codex", "claude"] as const;
const isModelId = Schema.is(ReviewFactoryModelId);
const drivers = {
  codex: ProviderDriverKind.make("codex"),
  claude: ProviderDriverKind.make("claudeAgent"),
};

function WorkerModels({
  environmentId,
  saved,
  busy,
  onSave,
}: {
  environmentId: EnvironmentId;
  saved: ReviewFactoryModels;
  busy: boolean;
  onSave: (names: ReviewFactoryModels) => void;
}) {
  const [draft, setDraft] = useState<ReviewFactoryModels | null>(null);
  const providers = useEnvironmentProviders().get(environmentId);
  const id = useId();
  if (!draft)
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
        <span className="font-medium">
          <T>Worker models</T>
        </span>
        <span className="text-muted-foreground wrap-anywhere">
          {saved.codex} + {saved.claude}
        </span>
        <Button
          size="xs"
          variant="outline"
          className="ml-auto"
          disabled={busy}
          onClick={() => setDraft(saved)}
        >
          <T>Edit models</T>
        </Button>
      </div>
    );
  const valid = models.every((who) => isModelId(draft[who]));
  const changed = models.some((who) => saved[who] !== draft[who]);
  return (
    <fieldset disabled={busy} className="grid min-w-0 gap-3 rounded-lg border p-3 text-xs">
      <legend className="px-1 font-medium">
        <T>Worker models</T>
      </legend>
      <div className="grid min-w-0 gap-3 @xl/my-work:grid-cols-2">
        {models.map((who) => {
          const driver = drivers[who];
          const provider = providers?.find(
            (p) => p.instanceId === defaultInstanceIdForDriver(driver) && p.driver === driver,
          );
          const available = provider?.models.map((model) => model.slug) ?? [];
          const choices = [
            ...new Set([
              saved[who],
              ...(available.length
                ? available
                : [
                    DEFAULT_MODEL_BY_PROVIDER[driver],
                    DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[driver],
                  ]),
            ]),
          ].filter(isModelId);
          const value = draft[who];
          const items = choices.includes(value)
            ? choices
            : choices.filter((name) => name.toLowerCase().includes(value.toLowerCase()));
          return (
            <div key={who} className="grid min-w-0 gap-1.5">
              <label className="font-medium" htmlFor={id + who}>
                {who === "codex" ? "Codex" : "Claude"}
              </label>
              <Autocomplete
                items={items}
                mode="none"
                openOnInputClick
                value={value}
                disabled={busy}
                onValueChange={(next) => setDraft({ ...draft, [who]: next })}
              >
                <AutocompleteInput
                  id={id + who}
                  size="sm"
                  showTrigger
                  spellCheck={false}
                  aria-invalid={!isModelId(value)}
                />
                {items.length ? (
                  <AutocompletePopup>
                    <AutocompleteList scrollAreaClassName="max-h-56">
                      {items.map((name, index) => (
                        <AutocompleteItem key={name} value={name} index={index}>
                          <span className="truncate">{name}</span>
                        </AutocompleteItem>
                      ))}
                    </AutocompleteList>
                  </AutocompletePopup>
                ) : null}
              </Autocomplete>
            </div>
          );
        })}
      </div>
      {valid ? (
        <p className="text-muted-foreground">
          <T>Choose a model or enter a model ID. Reviews already in progress keep their models.</T>
        </p>
      ) : (
        <p role="alert" className="text-warning-foreground">
          <T>
            Use 1–100 letters, numbers, dots, underscores or hyphens. Start with a letter or number.
          </T>
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setDraft(null)}>
          <T>Cancel</T>
        </Button>
        <Button size="sm" disabled={busy || !valid || !changed} onClick={() => onSave(draft)}>
          <T>Save models</T>
        </Button>
      </div>
    </fieldset>
  );
}

function Usage({ value, unit }: { value: number; unit: string | undefined }) {
  return unit === "calls" ? (
    <T>
      <Var>{Number(value.toFixed(2))}</Var> calls
    </T>
  ) : (
    <>${value.toFixed(2)}</>
  );
}

function AgentStages({ stages }: { stages: ReviewFactoryRun["stages"] }) {
  return (
    <dl className="grid min-w-0 gap-1 text-xs">
      {models.map((who) => (
        <div key={who} className="flex flex-wrap items-center justify-between gap-1">
          <dt className="flex items-center gap-1.5 capitalize">
            <BotIcon className="size-3.5 text-muted-foreground" aria-hidden />
            {who}
          </dt>
          <dd className="truncate text-muted-foreground">{stages[who]}</dd>
        </div>
      ))}
    </dl>
  );
}

function Workers({ board, compact = false }: { board: ReviewFactoryBoard; compact?: boolean }) {
  const open = board.feeds.find((f) => f.name === "OPEN");
  return (
    <div className="grid min-w-0 gap-2 @3xl/my-work:grid-cols-3">
      <div className="grid min-w-0 content-start gap-2 rounded-lg border bg-muted/25 p-3">
        <div className="flex items-center gap-2 font-medium">
          <ServerIcon aria-hidden className="size-4" />
          <T>Coordinator</T>
          <Badge variant={board.error ? "warning" : "secondary"}>{board.status}</Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          <T>Last sync</T> · {clock(open?.ok ?? 0)}
        </p>
        {!compact ? (
          <p className="text-xs text-muted-foreground">
            <T>Oldest queued</T> · {board.oldest ? duration(board.at - board.oldest) : "–"}
          </p>
        ) : null}
        {!compact && board.scan ? (
          <p className="text-xs wrap-anywhere" role="status">
            {board.scan.feed} · {board.scan.checked}/{board.scan.total}
            {board.scan.repo ? " · " + board.scan.repo + " #" + board.scan.number : ""}
          </p>
        ) : null}
        {!compact && board.oldest > 0 && board.at - board.oldest > 300000 ? (
          <Badge variant="warning">
            <T>Queue delayed</T>
          </Badge>
        ) : null}
      </div>
      {[1, 2].map((n) => {
        const job = board.rows.find((r) => r.status === "working" && r.worker === "Worker " + n);
        const replay = n === 2 ? board.background : null;
        const work = job ?? replay;
        return (
          <div key={n} className="grid min-w-0 content-start gap-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
              <ActivityIcon aria-hidden className="size-4" />
              <T>
                Worker <Var>{n}</Var>
              </T>
              {work ? (
                <Badge variant="info">
                  {duration(board.at - (job?.started ?? replay?.start ?? board.at))}
                </Badge>
              ) : (
                <Badge variant="secondary">
                  <T>Idle</T>
                </Badge>
              )}
              {!compact && job && board.at - job.heartbeat > 45000 ? (
                <Badge variant="warning">
                  <T>Heartbeat delayed</T>
                </Badge>
              ) : null}
            </div>
            {work ? (
              <>
                <p className="truncate text-xs font-medium">
                  {job
                    ? pr(job)
                    : replay?.kind +
                      " · " +
                      (replay?.repo
                        ? replay.repo.split("/")[1] + " #" + replay.number
                        : replay?.target.slice(0, 8))}
                </p>
                {!compact ? (
                  <>
                    {job ? (
                      <p className="text-xs text-muted-foreground wrap-anywhere">{job.models}</p>
                    ) : null}
                    <AgentStages stages={work.stages} />
                    {job ? (
                      <p className="text-xs text-muted-foreground">
                        <T>Heartbeat</T> · {duration(board.at - job.heartbeat)} · <T>Time left</T> ·{" "}
                        {duration(job.deadline - board.at)}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                {board.status === "disabled" ? <T>Off</T> : <T>Available for review</T>}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

// The host checks access and freshness on every read. Read the report again
// each time it is shown and drop it as soon as it is hidden.
function useReport(
  environmentId: EnvironmentId,
  id: string,
  shown: boolean,
  pullRequest?: MyWorkPullRequestRef,
  onRead?: () => void,
) {
  const reveal = useAtomCommand(myWorkEnvironment.revealFactory);
  const [detail, setDetail] = useState<ReviewFactoryDetail | null>(null);
  const [attempt, setAttempt] = useState(0);
  const read = useEffectEvent(() =>
    reveal({ environmentId, input: { id, ...(pullRequest ? { pullRequest } : {}) } }),
  );
  const afterRead = useEffectEvent(() => onRead?.());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the private report from the host while it is on screen.
  useEffect(() => {
    if (!shown) return;
    let current = true;
    void read().then((res) => {
      if (!current) return;
      setDetail(res._tag === "Success" ? res.value : { status: "unavailable" });
      afterRead();
    });
    return () => {
      current = false;
      setDetail(null);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Read again on retry and when the row shows another run.
  }, [shown, attempt, environmentId, id]);
  return { detail, pending: shown && !detail, retry: () => setAttempt((n) => n + 1) };
}

function PointOutcome({ outcome }: { outcome: string }) {
  return (
    <Badge variant={outcome === "open" || outcome === "disputed" ? "warning" : "secondary"}>
      {outcome === "closed" ? (
        <T>Gap closed</T>
      ) : outcome === "open" ? (
        <T>Gap still open</T>
      ) : outcome === "kept" ? (
        <T>Blocker kept</T>
      ) : outcome === "dropped" ? (
        <T>Blocker withdrawn</T>
      ) : (
        <T>Blocker still disputed</T>
      )}
    </Badge>
  );
}

function FactoryReport({ detail, onRetry }: { detail: ReviewFactoryDetail; onRetry: () => void }) {
  if (detail.status === "unavailable")
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p role="alert">
          <T>Could not verify access or freshness. Try again.</T>
        </p>
        <Button size="sm" variant="outline" onClick={onRetry}>
          <T>Retry</T>
        </Button>
      </div>
    );
  const { report } = detail;
  const answers = report.discussion?.rounds.at(-1);
  const findings = (items: typeof report.retained) =>
    [
      ...new Map(
        items.map((f) => [JSON.stringify([f.path, f.line, f.trigger, f.impact]), f]),
      ).entries(),
    ].map(([key, f]) => (
      <div key={key} className="grid gap-1 border-l-2 pl-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={f.severity === "blocker" ? "error" : "secondary"}>{f.severity}</Badge>
          <code>
            {f.path}:{f.line}
          </code>
        </div>
        <p>
          {f.trigger} · {f.behavior} · {f.impact}
        </p>
        <pre className="whitespace-pre-wrap rounded-md bg-muted p-2 text-xs">{f.evidence}</pre>
        <p>{f.fix}</p>
        <p className="text-muted-foreground">{f.verify}</p>
      </div>
    ));
  return (
    <section className="grid min-w-0 gap-3 rounded-lg border bg-background p-3 text-sm wrap-anywhere">
      {detail.status === "stale" ? (
        <Badge variant="warning">
          <T>Earlier revision</T>
        </Badge>
      ) : null}
      <h4 className="font-semibold">
        {report.vote === "approve" ? (
          <T>Approve</T>
        ) : report.vote === "changes" ? (
          <T>Request changes</T>
        ) : (
          <T>Needs human</T>
        )}
      </h4>
      <p className="whitespace-pre-wrap">{report.summary}</p>
      {findings(report.retained)}
      {report.delta ? (
        <p className="text-xs">
          <T>New</T> · {report.delta.added.join(", ") || "–"} · <T>Carried</T> ·{" "}
          {report.delta.carried.join(", ") || "–"} · <T>No longer flagged</T> ·{" "}
          {report.delta.absent.join(", ") || "–"}
        </p>
      ) : null}
      {report.disputes.length ? (
        <>
          <h5>
            <T>Disputed findings</T>
          </h5>
          {findings(report.disputes)}
        </>
      ) : null}
      {report.discussion && answers ? (
        <>
          <h5>
            <T>Discussion</T> · <T>Rounds</T> {report.discussion.rounds.length}
          </h5>
          {report.discussion.points.map((point) => (
            <div key={point.id} className="grid gap-1 border-l-2 pl-3">
              <div className="flex flex-wrap items-center gap-2">
                <PointOutcome outcome={point.outcome} />
                <span className="text-muted-foreground capitalize">{point.by}</span>
              </div>
              <p>{point.text}</p>
              {models.map((who) => {
                const answer = answers[who].items.find((item) => item.id === point.id);
                return answer ? (
                  <p key={who} className="text-muted-foreground">
                    <span className="capitalize">{who}</span> · {answer.status} · {answer.reason}
                  </p>
                ) : null;
              })}
            </div>
          ))}
          <h5>
            <T>Final decisions</T>
          </h5>
          {models.map((who) => (
            <p key={who}>
              <span className="capitalize">{who}</span> · {answers[who].vote} ·{" "}
              {answers[who].reason}
            </p>
          ))}
        </>
      ) : null}
      {models.map((who) => {
        const initial = report.initial[who],
          challenge = report.checks[who];
        return (
          <details key={who}>
            <summary className="cursor-pointer font-medium capitalize">
              {who} · {initial?.vote ?? "–"}
            </summary>
            <div className="mt-2 grid gap-2">
              <p>{initial?.coverage}</p>
              <p>{[...(initial?.gaps ?? []), ...(challenge?.gaps ?? [])].join(" · ")}</p>
              {findings(initial?.findings ?? [])}
              {challenge?.checks.map((c) => (
                <p key={c.id}>
                  {c.id} · {c.status} · {c.reason}
                </p>
              ))}
            </div>
          </details>
        );
      })}
      {[...new Set(report.drafts.flatMap((d) => d.signoff.objections))].map((o) => (
        <p key={o}>{o}</p>
      ))}
    </section>
  );
}

function Run({
  row,
  focused,
  now,
  control,
  environmentId,
}: {
  row: ReviewFactoryRun;
  focused: boolean;
  now: number;
  control: Control | null;
  environmentId: EnvironmentId;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- An inbox link opens the requested row once when its data arrives.
  useEffect(() => {
    if (!focused || !ref.current) return;
    ref.current.open = true;
    ref.current.scrollIntoView({ block: "nearest" });
    ref.current.querySelector("summary")?.focus({ preventScroll: true });
  }, [focused]);
  const [open, setOpen] = useState(false);
  const canReveal = useAtomValue(myWorkEnvironment.revealFactory.permissionAtom(environmentId));
  const report = useReport(environmentId, row.id, open && row.hasReport && canReveal);
  const openLink = useOpenLink(undefined);
  const url = "https://bitbucket.org/" + row.repo + "/pull-requests/" + row.number;
  return (
    <details
      ref={ref}
      id={"review-" + row.id}
      className="group min-w-0 border-t text-sm"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 py-3">
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 text-muted-foreground group-open:rotate-90"
        />
        <PullRequestGlyph.pullRequest aria-hidden className="size-4 text-muted-foreground" />
        <span className="max-w-[45%] truncate font-medium">{pr(row)}</span>
        <span className="order-last basis-full truncate pl-11 text-muted-foreground @2xl/my-work:order-none @2xl/my-work:min-w-20 @2xl/my-work:flex-1 @2xl/my-work:basis-auto @2xl/my-work:pl-0">
          {row.title}
        </span>
        <span className="ml-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {row.author ? <span className="max-w-40 truncate">{row.author}</span> : null}
          <code>{row.head.slice(0, 8)}</code>
        </span>
        {row.alert !== "ready" || row.stale ? (
          <Badge
            variant={
              row.stale
                ? "secondary"
                : row.status === "failed" || row.status === "needs human"
                  ? "warning"
                  : row.status === "working"
                    ? "info"
                    : "outline"
            }
          >
            {row.stale ? <T>Stale</T> : row.status}
          </Badge>
        ) : null}
        {row.alert === "ready" && !row.stale ? (
          <Badge variant="success">
            <CheckCircle2Icon aria-hidden />
            <T>Review ready</T>
          </Badge>
        ) : null}
      </summary>
      <div className="mb-3 grid min-w-0 gap-3 rounded-lg bg-muted/35 p-3">
        <p className="text-xs text-muted-foreground wrap-anywhere">
          {row.repo} · {row.id.slice(0, 8)} · {row.host} · {row.mode} · {row.worker || "–"} ·{" "}
          <T>Attempt</T> {row.attempt} ·{" "}
          {duration((row.finished || now) - (row.started || row.created))} ·{" "}
          {row.tokens.toLocaleString()} <T>tokens</T> · <Usage value={row.cost} unit={row.unit} /> ·{" "}
          {row.alert || "–"} · {clock(row.created)}
        </p>
        <p className="text-xs text-muted-foreground wrap-anywhere">
          {row.models} · <T>Checklist</T> {row.version} {row.rules.join(" · ")}
        </p>
        {row.reverted ? (
          <p>
            <T>A lesson used here was reverted.</T>
          </p>
        ) : null}
        {row.error ? <p role="status">{row.error}</p> : null}
        {row.late ? (
          <p>
            <T>The human review came first.</T>
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            render={<a href={url} target="_blank" rel="noopener noreferrer" />}
            onClick={(e) => {
              e.preventDefault();
              void openLink(url, { event: e }).catch(console.error);
            }}
          >
            <T>Open PR</T>
            <ExternalLinkIcon aria-hidden />
          </Button>
          {control ? (
            <>
              {row.status === "queued" || row.status === "working" ? (
                <Button size="sm" variant="outline" onClick={() => control("cancel", row.id)}>
                  <T>Cancel</T>
                </Button>
              ) : null}
              {row.canRun ? (
                <Button size="sm" variant="outline" onClick={() => control("rerun", row.id)}>
                  {row.status === "failed" ? <T>Retry</T> : <T>Rerun</T>}
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => control(row.muted ? "unmute" : "mute", row.id)}
              >
                {row.muted ? <T>Unmute</T> : <T>Mute</T>}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => control(row.paused ? "startRepo" : "stopRepo", row.id)}
              >
                {row.paused ? <T>Resume repository</T> : <T>Pause repository</T>}
              </Button>
            </>
          ) : null}
        </div>
        {report.detail ? (
          <FactoryReport detail={report.detail} onRetry={report.retry} />
        ) : report.pending ? (
          <p role="status" className="text-xs text-muted-foreground">
            <T>Loading…</T>
          </p>
        ) : null}
      </div>
    </details>
  );
}
function Learning({ board, control }: { board: ReviewFactoryBoard; control: Control | null }) {
  const m = board.metrics;
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span>
          <T>Comparable decisions</T> · {m.verified}/{m.decisions}
        </span>
        <span>
          <T>Missed blockers</T> · {m.misses}/{m.blockers}
        </span>
        <span>
          <T>False alarms</T> · {m.falseAlarms}/{m.adjudicated}
        </span>
        {control ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => control(board.frozen ? "unfreeze" : "freeze")}
          >
            {board.frozen ? <T>Resume learning</T> : <T>Freeze learning</T>}
          </Button>
        ) : null}
      </div>
      {!board.lessons.length ? (
        <p className="text-muted-foreground">
          <T>Waiting for verified evidence and independent replay cases.</T>
        </p>
      ) : null}
      {board.lessons.map((l) => (
        <article key={l.id} className="grid gap-2 rounded-lg border p-3 wrap-anywhere">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={l.status === "active" ? "success" : "secondary"}>{l.status}</Badge>
            {l.repo} · {l.path} · {l.id.slice(0, 8)}
          </div>
          <p>{l.text}</p>
          <p className="text-xs text-muted-foreground">
            <T>Source</T> · {l.source.slice(0, 8)} · <T>Previous version</T> ·{" "}
            {l.parent.join(", ") || "–"}
          </p>
          {l.results?.length ? (
            <details>
              <summary className="cursor-pointer text-xs">
                <T>Test results</T>
              </summary>
              <div className="mt-2 grid gap-1 text-xs tabular-nums">
                {l.results.map((x) => (
                  <div key={x.index}>
                    {x.role} · {x.index} · {x.before} → {x.after} · {duration(x.duration)} ·{" "}
                    <Usage value={x.cost} unit={board.mode === "cli" ? "calls" : "usd"} />
                  </div>
                ))}
              </div>
            </details>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {l.reason} · <T>Replays</T> {l.completed}/{l.total} · <T>Monitored</T> {l.observed}/10 ·{" "}
            <T>Regressions</T> {l.faults}
          </p>
          {l.status === "active" && control ? (
            <div>
              <Button size="sm" variant="outline" onClick={() => control("revert", l.id)}>
                <T>Revert</T>
              </Button>
            </div>
          ) : null}
        </article>
      ))}
      {board.outcomes.map((o) => (
        <div key={o.event} className="grid min-w-0 gap-1 border-t pt-2 text-xs wrap-anywhere">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{o.quality}</Badge>
            {o.repo} #{o.number} · {o.head?.slice(0, 8) || "–"} · {o.run.slice(0, 8)} ·{" "}
            {clock(o.at)}
          </div>
          <p>
            <T>Worker</T> · {o.prediction || "–"} · <T>Human</T> · {o.human} ·{" "}
            {o.issue || o.reason || o.outcome}
          </p>
          <p className="text-muted-foreground">{o.evidence}</p>
        </div>
      ))}
    </div>
  );
}

function Health({ board }: { board: ReviewFactoryBoard }) {
  const m = board.metrics;
  return (
    <div className="grid min-w-0 gap-3 text-xs">
      <p>
        <T>Reports</T> · {m.reports} · <T>Needs human</T> · {m.abstentions} · <T>Late</T> · {m.late}{" "}
        · <T>Missed before review</T> · {m.missed}
      </p>
      <div className="flex flex-wrap gap-3">
        {board.mode === "cli" && board.spend.some((s) => s.uncapped) ? (
          <span className="font-medium">
            <T>Today (UTC) · No daily CLI limit</T>
          </span>
        ) : null}
        {board.spend.map((s) => (
          <span key={s.name}>
            <span className="capitalize">{s.name}</span> ·{" "}
            {board.mode === "cli" ? (
              <>
                {!s.uncapped && <>{s.spent} / </>}
                <Usage value={s.uncapped ? s.spent : s.limit} unit="calls" />
              </>
            ) : (
              <>
                ${s.spent.toFixed(2)} / ${s.limit}
              </>
            )}
          </span>
        ))}
      </div>
      {board.performance?.map((item) => (
        <p key={item.version} className="wrap-anywhere">
          {item.version} · {item.reports} <T>Reports</T> · {duration(item.median)} ·{" "}
          <Usage value={item.meanCost} unit={item.unit} /> · <T>On time</T> {item.onTime}/
          {item.reports}
        </p>
      ))}
      {board.feeds.map((f) => (
        <p key={f.name}>
          {f.name} · {f.count} · {clock(f.ok)} · {f.error || clock(f.next)}
        </p>
      ))}
      <h4 className="font-medium">
        <T>Recent activity</T>
      </h4>
      {board.events.map((e) => (
        <p key={e.seq} className="text-muted-foreground">
          {clock(e.at)} · {e.type} · {e.target}
        </p>
      ))}
    </div>
  );
}

function useFactoryBoard(
  environmentId: EnvironmentId,
  cursor: number,
  focus: string,
  pullRequest?: MyWorkPullRequestRef,
) {
  const session = useEnvironmentSessionId(environmentId);
  const query = useEnvironmentQuery(
    session ? myWorkEnvironment.factory(environmentId, cursor, session, focus, pullRequest) : null,
  );
  const refresh = query.refresh;
  const board = query.data;
  const interval = board?.active || board?.background || board?.switching ? 5000 : 20000;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the host coordinator while this page is visible.
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    const timer = window.setInterval(onVisible, interval);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh, interval]);
  return { session, query, refresh, board };
}

function CurrentReport({
  environmentId,
  pullRequest,
  row,
  refresh,
}: {
  environmentId: EnvironmentId;
  pullRequest: MyWorkPullRequestRef;
  row: ReviewFactoryRun;
  refresh: () => void;
}) {
  const [hidden, setHidden] = useState(false);
  const report = useReport(environmentId, row.id, !hidden, pullRequest, refresh);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="success">
          <T>Saved review</T>
        </Badge>
        <code className="text-xs text-muted-foreground">{row.head.slice(0, 8)}</code>
        <span className="text-xs text-muted-foreground">{clock(row.finished)}</span>
        <Button size="sm" variant="outline" onClick={() => setHidden(!hidden)}>
          {hidden ? <T>Reveal report</T> : <T>Hide report</T>}
        </Button>
      </div>
      {report.detail ? (
        <FactoryReport
          detail={report.detail.status === "current" ? report.detail : { status: "unavailable" }}
          onRetry={report.retry}
        />
      ) : report.pending ? (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Loading…</T>
        </p>
      ) : null}
    </>
  );
}

export function FactoryRecommendation({
  environmentId,
  pullRequest,
  onOpen,
}: {
  environmentId: EnvironmentId;
  pullRequest: MyWorkPullRequest;
  onOpen: () => void;
}) {
  const { workspace, repo, number, draft } = pullRequest;
  const ref = { workspace, repo, number };
  const { session, query, board, refresh } = useFactoryBoard(environmentId, 0, "", ref);
  const allowed = useAtomValue(myWorkEnvironment.revealFactory.permissionAtom(environmentId));
  const run = board?.rows.find(
    (row) =>
      row.id === board.recommendation &&
      !row.stale &&
      !row.excluded &&
      row.host === "OPEN" &&
      row.number === number &&
      row.repo.toLowerCase() === (workspace + "/" + repo).toLowerCase(),
  );
  return (
    <section className="grid min-w-0 gap-3 border-t pt-3" aria-live="polite">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          <T>Review recommendation</T>
        </h3>
        <Button size="xs" variant="outline" onClick={onOpen}>
          <T>Review factory</T>
        </Button>
      </header>
      {draft ? (
        <p className="text-sm text-muted-foreground">
          <T>Drafts are reviewed when they are ready.</T>
        </p>
      ) : !allowed || !session || query.error || !board ? (
        <p className="text-sm text-muted-foreground">
          {query.isPending ? (
            <T>Checking for a saved review…</T>
          ) : (
            <T>Private service unavailable for this session</T>
          )}
        </p>
      ) : board.switching ? (
        <p role="status">
          <T>Updating factory…</T>
        </p>
      ) : board.status === "disabled" ? (
        <p className="text-sm text-muted-foreground">
          <T>Review factory is off.</T>
        </p>
      ) : board.savedCheck === "unavailable" ? (
        <p className="text-sm text-muted-foreground">
          <T>Couldn’t verify this PR with Bitbucket. Saved reviews stay in History.</T>
        </p>
      ) : board.savedCheck === "paused" ? (
        <p className="text-sm text-muted-foreground">
          <T>Resume Review factory to check for a saved review.</T>
        </p>
      ) : run?.hasReport ? (
        <CurrentReport
          key={JSON.stringify([environmentId, session, run.id, run.head])}
          environmentId={environmentId}
          pullRequest={ref}
          row={run}
          refresh={refresh}
        />
      ) : run ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="secondary">{run.status}</Badge>
            {run.worker}
            <code>{run.head.slice(0, 8)}</code>
          </div>
          {run.status === "working" ? <AgentStages stages={run.stages} /> : null}
          {run.error ? <p className="text-xs wrap-anywhere">{run.error}</p> : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          <T>No review for the current revision yet.</T>
        </p>
      )}
    </section>
  );
}

const pullRequestKey = (row: ReviewFactoryRun) => row.repo + "#" + row.number;

// The board prioritizes unread alerts. Remember only the order of their pull
// requests, so opening a report, late arrivals and a rerun's report cannot move
// existing rows or retain revoked report data. A PR that closes while listed
// stays until a refresh, which waits for a board newer than the one on screen.
function useInboxRows(scope: string, rows: readonly ReviewFactoryRun[], at: number) {
  const [order, setOrder] = useState<{
    scope: string;
    keys: string[];
    sweep: number | "next" | null;
  }>({ scope, keys: [], sweep: null });
  const current = scope === order.scope;
  const previous = current ? order.keys : [];
  const sweep = current ? order.sweep : null;
  const sweeping = typeof sweep === "number" && at > sweep;
  const positions = new Map(previous.map((key, index) => [key, index]));
  const position = (row: ReviewFactoryRun) => positions.get(pullRequestKey(row)) ?? previous.length;
  const inbox = rows
    .filter(
      (row) =>
        !row.excluded &&
        row.latestReport !== false &&
        (row.alert === "ready" || row.alert === "read") &&
        (row.host === "OPEN" || (!sweeping && positions.has(pullRequestKey(row)))),
    )
    .sort((a, b) => position(a) - position(b) || a.finished - b.finished);
  const pending = sweeping ? null : sweep === "next" ? at : sweep;
  if (
    !current ||
    pending !== order.sweep ||
    previous.length !== inbox.length ||
    inbox.some((row, i) => pullRequestKey(row) !== previous[i])
  ) {
    setOrder({ scope, keys: inbox.map(pullRequestKey), sweep: pending });
  }
  return { inbox, tidy: () => setOrder((order) => ({ ...order, sweep: "next" })) };
}

export function ReviewFactoryPanel({
  environmentId,
  focus = "",
}: {
  environmentId: EnvironmentId;
  focus?: string;
}) {
  const [cursor, setCursor] = useState(0);
  const [tab, setTab] = useState(focus ? "history" : "queue");
  const [notice, setNotice] = useState("");
  const gt = useGT();
  const { session, query, refresh, board } = useFactoryBoard(environmentId, cursor, focus);
  const { inbox, tidy } = useInboxRows(
    JSON.stringify([environmentId, session, cursor]),
    tab === "inbox" && board && !query.error ? board.rows : [],
    board?.at ?? 0,
  );
  const [pending, setPending] = useState(false);
  const [checking, setChecking] = useState(false);
  const navigate = useNavigate();
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canControl = useAtomValue(myWorkEnvironment.controlFactory.permissionAtom(environmentId));
  const send = useAtomCommand(myWorkEnvironment.controlFactory);
  if (!board || query.error)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          <T>Review factory</T> ·{" "}
          {query.isPending ? (
            <T>Connecting</T>
          ) : (
            <T>Private service unavailable for this session</T>
          )}
        </span>
        <Button size="xs" variant="ghost" onClick={refresh}>
          <T>Refresh</T>
        </Button>
      </div>
    );
  const control: Control = async (action, target = "", workerModels) => {
    if (pending || board.switching) return;
    setPending(true);
    const result = await send({
      environmentId,
      input: {
        action,
        target,
        requestId: randomUUID(),
        version: board.seq,
        ...(workerModels ? { workerModels } : {}),
      },
    });
    setPending(false);
    if (result._tag === "Success" && (result.value === "ok" || result.value === "setup")) {
      setNotice("");
    } else if (action === "setModels") {
      setNotice(gt`Couldn’t save worker models. Refresh and try again.`);
    } else {
      setNotice(gt`The queue changed or is unavailable. Refresh and try again.`);
    }
    refresh();
  };
  const refreshInbox = async () => {
    setChecking(true);
    const result = canControl
      ? await send({
          environmentId,
          input: { action: "recheck", target: "", requestId: randomUUID(), version: board.seq },
        })
      : null;
    setChecking(false);
    setNotice(
      result?._tag === "Success" && result.value === "ok"
        ? ""
        : gt`Couldn’t check Bitbucket. Inbox shows the last known state.`,
    );
    tidy();
    refresh();
  };
  const disabled = board.status === "disabled";
  const tabs = [
    ["queue", gt`Queue`],
    ["inbox", gt`Inbox`],
    ["history", gt`History`],
    ["learning", gt`Learning`],
    ["health", gt`Health`],
  ] as const;
  let rows = board.rows;
  if (tab === "inbox") rows = inbox;
  if (tab === "queue") {
    rows = board.rows.filter(
      (row) =>
        row.latest !== false &&
        !row.excluded &&
        !row.stale &&
        row.host === "OPEN" &&
        row.status !== "cancelled" &&
        row.status !== "needs human",
    );
  }
  return (
    <section
      className="grid min-w-0 gap-4 rounded-xl border bg-card p-4"
      aria-label={gt`Review factory`}
    >
      <header className="flex flex-wrap items-center gap-2">
        <LockKeyholeIcon aria-hidden className="size-4 text-muted-foreground" />
        <h2 className="font-semibold">
          <T>Review factory</T>
        </h2>
        {disabled ? (
          <Badge variant="secondary">
            <T>Off</T>
          </Badge>
        ) : (
          <>
            <span className="order-last basis-full text-xs text-muted-foreground @xl/my-work:order-none @xl/my-work:flex-1 @xl/my-work:basis-auto">
              <T>
                <Var>{board.active}</Var> running · <Var>{board.queued}</Var> queued
              </T>
            </span>
            <span role="status" className="ml-auto">
              {board.alerts ? (
                <Badge variant="success">
                  <T>
                    <Var>{board.alerts}</Var> ready
                  </T>
                </Badge>
              ) : null}
            </span>
            {canControl ? (
              <Button
                size="sm"
                variant="outline"
                disabled={pending || board.switching}
                onClick={() => control(board.status === "paused" ? "resume" : "pause")}
              >
                {board.status === "paused" ? <T>Resume</T> : <T>Pause</T>}
              </Button>
            ) : null}
          </>
        )}
        {canControl && board.mode ? (
          <div className={disabled ? "ml-auto" : undefined}>
            <Button
              size="sm"
              variant={disabled ? "default" : "outline"}
              disabled={pending || board.switching}
              onClick={() => control(disabled ? "enable" : "disable")}
            >
              {board.switching || pending ? (
                <T>Updating factory…</T>
              ) : disabled ? (
                <T>Enable</T>
              ) : (
                <T>Disable</T>
              )}
            </Button>
          </div>
        ) : null}
      </header>
      {canControl && board.mode === "cli" && board.workerModels ? (
        <WorkerModels
          key={JSON.stringify([
            environmentId,
            session,
            board.workerModels.codex,
            board.workerModels.claude,
          ])}
          environmentId={environmentId}
          saved={board.workerModels}
          busy={pending || Boolean(board.switching)}
          onSave={(names) => control("setModels", "", names)}
        />
      ) : null}
      {board.exclusions ? (
        <div className="grid min-w-0 gap-2 border-y py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">
              <T>My work PR exclusions</T>
            </span>
            {board.exclusionRuleCount !== undefined ? (
              <span className="text-muted-foreground">
                <T>Rules</T> · {board.exclusionRuleCount}
              </span>
            ) : null}
            {canControl && canWriteSettings ? (
              <Button
                className="ml-auto"
                size="xs"
                variant="outline"
                onClick={() =>
                  void navigate({
                    to: "/settings/source-control",
                    search: { machine: environmentId },
                    hash: "my-work-pr-exclusions",
                    hashScrollIntoView: false,
                  })
                }
              >
                <T>Edit rules</T>
              </Button>
            ) : null}
          </div>
          {board.exclusions.length ? (
            <details className="min-w-0">
              <summary className="cursor-pointer">
                <T>Excluded PRs</T> · {board.exclusions.length}
              </summary>
              <ul className="mt-2 grid max-h-48 gap-1 overflow-y-auto">
                {board.exclusions.map(({ repo, number, rule }) => (
                  <li
                    key={repo + "#" + number}
                    className="flex flex-wrap justify-between gap-x-3 rounded bg-muted/40 px-2 py-1.5 wrap-anywhere"
                  >
                    <span>
                      {repo} #{number}
                    </span>
                    <code className="text-muted-foreground">{rule}</code>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
      {notice || board.error ? (
        <p role="alert" className="text-sm wrap-anywhere text-warning-foreground">
          {notice || board.error}
        </p>
      ) : null}
      {disabled ? (
        <>
          <p className="text-sm text-muted-foreground">
            {canControl && board.mode === "cli" ? (
              <T>
                Enable to check your Bitbucket review requests with TWG and use your signed-in Codex
                and Claude accounts. Reviews stay private. Nothing is posted.
              </T>
            ) : canControl && board.mode === "api" ? (
              <T>
                Enable to start polling and use the configured model budget. Reviews stay private.
              </T>
            ) : (
              <T>The host service is connected. Live polling and model spending are off.</T>
            )}
          </p>
          <Workers board={board} />
        </>
      ) : (
        <>
          {board.feeds.some(
            (f) => f.error || !f.ok || board.at - f.ok > (f.name === "OPEN" ? 240000 : 1200000),
          ) ? (
            <p role="alert" className={tab === "inbox" ? "order-last text-xs" : "text-xs"}>
              <T>Sync incomplete. Check Health for the last successful poll.</T>
            </p>
          ) : null}
          <Workers board={board} compact={tab === "inbox"} />
          {board.delayedAlerts ? (
            <p role="status" className={tab === "inbox" ? "order-last text-xs" : "text-xs"}>
              <T>Some alerts are waiting for a freshness check.</T>
            </p>
          ) : null}
          <div className="flex flex-wrap gap-1">
            {tabs.map(([id, label]) => (
              <Button
                key={id}
                size="xs"
                variant={tab === id ? "secondary" : "ghost"}
                aria-pressed={tab === id}
                onClick={() => {
                  setTab(id);
                  setCursor(0);
                }}
              >
                {label}
              </Button>
            ))}
            {tab === "inbox" ? (
              <div className="ml-auto">
                <Button size="xs" variant="outline" disabled={checking} onClick={refreshInbox}>
                  {checking ? <T>Checking Bitbucket…</T> : <T>Refresh</T>}
                </Button>
              </div>
            ) : null}
          </div>
          {tab === "learning" ? (
            <Learning board={board} control={canControl ? control : null} />
          ) : tab === "health" ? (
            <Health board={board} />
          ) : (
            <div className="grid min-w-0">
              {rows.map((row) => (
                <Run
                  key={JSON.stringify([environmentId, session, row.id, row.stale])}
                  row={row}
                  focused={tab === "history" && focus === row.id}
                  now={board.at}
                  environmentId={environmentId}
                  control={canControl && !row.excluded ? control : null}
                />
              ))}
              {!rows.length ? (
                <p className="py-2 text-sm text-muted-foreground">
                  <T>No reviews in this view.</T>
                </p>
              ) : null}
              {tab === "queue" && board.waiting.length ? (
                <p className="text-xs text-muted-foreground">
                  <T>Drafts</T> · {board.waiting.join(", ")}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {cursor ? (
                  <Button size="sm" variant="outline" onClick={() => setCursor(0)}>
                    <T>Latest</T>
                  </Button>
                ) : null}
                {board.next ? (
                  <Button size="sm" variant="outline" onClick={() => setCursor(board.next)}>
                    <T>Older reviews</T>
                  </Button>
                ) : null}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
