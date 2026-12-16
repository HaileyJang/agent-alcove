import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import type { CatchUpCoverage, CatchUpRun } from "@t3tools/contracts";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { useRef } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { useClientSettings } from "~/hooks/useSettings";
import { type MarkdownExtensions, wordsHast } from "~/markdown/wordsHast";
import { formatDateTimeTimestamp } from "~/timestampFormat";

import {
  type CatchUpBadge,
  catchUpCoverageTotals,
  type CatchUpOutlineEntry,
  catchUpReportOutline,
  catchUpRunBadge,
  resolveCatchUpTimeZone,
} from "./catchUp.logic";

const BADGE_LABELS = {
  collecting: msg({ context: "state of a catch-up whose material is being gathered" })`Collecting`,
  summarizing: msg({ context: "state of a catch-up whose report is being written" })`Agent running`,
  done: msg({ context: "state of a catch-up that finished and read everything" })`Done`,
  partial: msg({ context: "state of a catch-up that finished but skipped some material" })`Partial`,
  failed: msg({ context: "state of a catch-up" })`Failed`,
  interrupted: msg({ context: "state of a catch-up" })`Interrupted`,
} satisfies Record<CatchUpBadge, unknown>;

const BADGE_VARIANTS = {
  collecting: "info",
  summarizing: "info",
  done: "success",
  partial: "warning",
  failed: "error",
  interrupted: "secondary",
} as const satisfies Record<CatchUpBadge, string>;

export function CatchUpStateBadge({ badge }: { badge: CatchUpBadge }) {
  const m = useMessages();
  return (
    <Badge variant={BADGE_VARIANTS[badge]} size="sm">
      {m(BADGE_LABELS[badge])}
    </Badge>
  );
}

/** Both ends of a window as the catch-up's zone shows them, with the zone's short name. */
export function CatchUpRange({
  from,
  to,
  timeZone,
}: {
  from: string;
  to: string;
  timeZone: string;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const zone = resolveCatchUpTimeZone(timeZone);
  return gt`${{ from: formatDateTimeTimestamp(from, timestampFormat, zone) }} to ${{ to: formatDateTimeTimestamp(to, timestampFormat, zone) }} ${{ zone: scheduleTimeZoneLabel(zone) ?? zone }}`;
}

interface ReportView {
  readonly markdown: MarkdownExtensions;
  readonly outline: ReadonlyArray<CatchUpOutlineEntry>;
}

// One per run: the Markdown renderer caches its parse by the extensions object. The report
// repeats what people wrote in Slack and Bitbucket, so it is inert: only an address the server
// indexed for the run, on an origin the run names, becomes a link.
const reportViews = new WeakMap<CatchUpRun, ReportView>();

function reportView(run: CatchUpRun): ReportView {
  let view = reportViews.get(run);
  if (view === undefined) {
    const markdown: MarkdownExtensions = {
      inert: true,
      citations: { urls: run.citations, origins: run.origins },
    };
    const tree = wordsHast(run.report, {
      math: false,
      breaks: false,
      escapeHtml: false,
      insights: false,
      extensions: markdown,
    });
    view = { markdown, outline: catchUpReportOutline(tree) };
    reportViews.set(run, view);
  }
  return view;
}

function CoverageSummary({ coverage }: { coverage: CatchUpCoverage }) {
  const gt = useGT();
  const { channels, threads, merged, raised, excluded } = catchUpCoverageTotals(coverage);
  return gt`${plural(
    { channels },
    { one: part`${{ channels }} channel`, other: part`${{ channels }} channels` },
  )}, ${plural(
    { threads },
    { one: part`${{ threads }} thread`, other: part`${{ threads }} threads` },
  )}; pull requests: ${{ merged }} merged, ${{ raised }} raised, ${{ excluded }} left out`;
}

function RunNotice({ run }: { run: CatchUpRun }) {
  if (run.state === "collecting") {
    return (
      <p className="text-sm text-muted-foreground">
        <T>Reading Slack and Bitbucket for this window. The report will appear here.</T>
      </p>
    );
  }
  if (run.state === "summarizing") {
    return run.report === "" ? (
      <p className="text-sm text-muted-foreground">
        <T>The agent is writing the report. It will appear here.</T>
      </p>
    ) : null;
  }
  if (run.state === "failed") {
    return (
      <p className="text-sm wrap-anywhere text-warning-foreground">
        {run.failure ?? <T>The catch-up stopped before it finished.</T>}{" "}
        <T>Generate starts a new run.</T>
      </p>
    );
  }
  if (run.state === "interrupted") {
    return (
      <p className="text-sm text-warning-foreground">
        <T>The catch-up was interrupted. Generate starts a new run.</T>
      </p>
    );
  }
  return run.report === "" ? (
    <p className="text-sm text-muted-foreground">
      <T>The agent gave no report. Open the thread to see what it did.</T>
    </p>
  ) : null;
}

/** One catch-up: its window, how the run went and what it read, then the report with its outline. */
export function CatchUpReport({
  run,
  onOpenThread,
}: {
  run: CatchUpRun;
  /** Opens the thread the run's agent wrote in. */
  onOpenThread: (() => void) | null;
}) {
  const gt = useGT();
  const reportRef = useRef<HTMLDivElement>(null);
  const { markdown, outline } = reportView(run);
  const gaps = run.coverage?.gaps ?? [];
  const notes = run.coverage?.notes ?? [];
  const scrollToSection = (id: string) => {
    // By element, never by the URL's fragment: desktop keeps its route there.
    Array.from(reportRef.current?.querySelectorAll<HTMLElement>("[id]") ?? [])
      .find((element) => element.id === id)
      ?.scrollIntoView({ block: "start" });
  };
  return (
    <div
      className={
        outline.length > 0
          ? "grid min-w-0 gap-6 @3xl/catch-up:grid-cols-[11rem_minmax(0,1fr)]"
          : "min-w-0"
      }
    >
      {outline.length > 0 ? (
        <nav
          aria-label={gt`On this page`}
          className="hidden self-start @3xl/catch-up:sticky @3xl/catch-up:top-6 @3xl/catch-up:block"
        >
          <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">
            <T>On this page</T>
          </p>
          <ul className="flex flex-col gap-0.5">
            {outline.map((section) => (
              <li key={section.id}>
                <button
                  type="button"
                  className="w-full truncate rounded-md px-2 py-1 text-left text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={() => scrollToSection(section.id)}
                >
                  {section.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      <article className="flex min-w-0 flex-col gap-3">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-sm font-semibold">
            <CatchUpRange from={run.from} to={run.to} timeZone={run.timeZone} />
          </h2>
          {/* Only the state is announced: the time beside it changes every minute. */}
          <span role="status" className="inline-flex">
            <CatchUpStateBadge badge={catchUpRunBadge(run)} />
          </span>
          {run.finishedAt === null ? null : (
            <span className="text-xs text-muted-foreground">
              <RelativeTime timestamp={run.finishedAt} />
            </span>
          )}
          {run.coverage === null ? null : (
            <span className="text-xs text-muted-foreground">
              <CoverageSummary coverage={run.coverage} />
            </span>
          )}
          <span className="flex-1" />
          {onOpenThread === null ? null : (
            <Button variant="ghost" size="xs" onClick={onOpenThread}>
              <T>Open thread</T>
            </Button>
          )}
        </header>
        {gaps.length > 0 ? (
          <div className="rounded-lg border border-warning/32 bg-warning/8 px-3 py-2 text-xs text-warning-foreground">
            <p className="font-medium">
              <T>Not everything was read</T>
            </p>
            <ul className="list-disc ps-4 wrap-anywhere">
              {gaps.map((gap) => (
                <li key={gap}>{gap}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {notes.length > 0 ? (
          <ul className="flex flex-col gap-0.5 text-xs wrap-anywhere text-muted-foreground">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : null}
        <RunNotice run={run} />
        {run.report === "" ? null : (
          <div ref={reportRef} className="min-w-0 text-sm">
            <ChatMarkdown
              text={run.report}
              cwd={undefined}
              extensions={markdown}
              headingLevelOffset={1}
            />
          </div>
        )}
      </article>
    </div>
  );
}
