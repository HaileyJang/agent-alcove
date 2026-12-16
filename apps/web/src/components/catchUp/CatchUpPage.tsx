import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthSettingsWriteScope, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon, NewspaperIcon, PlayIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useContext, useId, useState } from "react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "~/components/ui/menu";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { catchUpEnvironment, useCatchUpEnvironmentId } from "~/state/catchUp";
import { useQuietThreadShells } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { buildThreadRouteParams } from "~/threadRoutes";

import { canRunMyWorkReview } from "../myWork/myWork.logic";
import { useScratchThreadModel } from "../myWork/useScratchThreadModel";
import {
  type CatchUpBadge,
  type CatchUpBlock,
  type CatchUpGenerateState,
  type CatchUpHistoryEntry,
  type CatchUpPreset,
  type CatchUpReady,
  catchUpRunBadge,
  catchUpSelection,
  catchUpThreadBadge,
  catchUpWindowProblem,
  formatCatchUpInput,
  listCatchUpHistory,
  resolveCatchUpBlock,
  resolveCatchUpGenerateState,
  resolveCatchUpTimeZone,
  resolveCatchUpViewState,
  resolveCatchUpWindow,
  resolveShownCatchUp,
} from "./catchUp.logic";
import { CatchUpRange, CatchUpReport, CatchUpStateBadge } from "./CatchUpReport";
import { CatchUpWindowPicker, CatchUpWindowProblemText } from "./CatchUpWindowPicker";
import { useCatchUpRun } from "./useCatchUpRun";
import { useStartCatchUp } from "./useStartCatchUp";

const isoOf = (instant: number) => new Date(instant).toISOString();

function CatchUpShell({ toolbar, children }: { toolbar?: ReactNode; children: ReactNode }) {
  const gt = useGT();
  return (
    <SidebarInset
      {...workspaceAreaProps("catch-up", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="@container/catch-up flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Catch up breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T>Catch up</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        {toolbar}
        <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
            {children}
          </WorkspacePageContainer>
        </div>
      </div>
    </SidebarInset>
  );
}

function StateMessage({ children }: { children: ReactNode }) {
  return (
    <Empty role="status">
      <EmptyHeader>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function TurnOnCard({
  environmentId,
  environmentName,
}: {
  environmentId: EnvironmentId;
  environmentName: string;
}) {
  const registry = useContext(RegistryContext);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const [saving, setSaving] = useState(false);
  const turnOn = () => {
    setSaving(true);
    updateSettings(
      { catchUp: { enabled: true } },
      {
        onSaved: () => {
          setSaving(false);
          catchUpEnvironment.refresh(registry, environmentId);
        },
        onFailed: () => setSaving(false),
      },
    );
  };
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <NewspaperIcon />
        </EmptyMedia>
        <EmptyTitle>
          <T>Turn on Catch up</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>
            An agent writes a rundown of a time window from the Slack channels and Bitbucket
            repositories you choose. The server on <Var>{environmentName}</Var> reads Slack and
            Bitbucket with that machine's credentials. Everyone who can view this environment,
            including paired devices, will see the catch-ups.
          </T>
        </EmptyDescription>
      </EmptyHeader>
      {canWriteSettings ? (
        <EmptyContent>
          <Button disabled={saving} onClick={turnOn}>
            {saving ? <Spinner /> : null}
            <T>Turn on</T>
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}

function BlockReason({ block, environmentName }: { block: CatchUpBlock; environmentName: string }) {
  const gt = useGT();
  if (block.kind === "problems") {
    const intro = <T>Finish the Catch-up settings to generate:</T>;
    const [only, ...more] = block.problems;
    // One problem reads as one line; several are a list.
    if (more.length === 0) {
      return (
        <span className="wrap-anywhere">
          {intro} {only}
        </span>
      );
    }
    return (
      <>
        {intro}
        <ul className="list-disc ps-4 wrap-anywhere">
          {block.problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      </>
    );
  }
  if (block.kind === "permission") {
    return gt`This connection lacks permission to start catch-ups on ${{ environment: environmentName }}.`;
  }
  if (block.kind === "model") {
    return gt`Catch-ups run on Claude or Codex. Pick one as your default model.`;
  }
  return <CatchUpWindowProblemText problem={block.problem} />;
}

function HistoryMenu({
  history,
  shownThreadId,
  shownBadge,
  timeZone,
  onPick,
}: {
  history: ReadonlyArray<CatchUpHistoryEntry>;
  shownThreadId: ThreadId | null;
  /** The shown run's state as the server gave it; the other rows have only their thread's. */
  shownBadge: CatchUpBadge | null;
  timeZone: string;
  onPick: (threadId: ThreadId) => void;
}) {
  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline" size="sm" />}>
        <T>History</T>
        <ChevronDownIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        {history.length === 0 ? (
          <MenuItem disabled>
            <T>No catch-ups yet</T>
          </MenuItem>
        ) : (
          <MenuRadioGroup
            value={shownThreadId ?? ""}
            onValueChange={(value) => {
              const picked = history.find((entry) => entry.threadId === value);
              if (picked !== undefined) onPick(picked.threadId);
            }}
          >
            {history.map((entry) => {
              const badge =
                entry.threadId === shownThreadId && shownBadge !== null
                  ? shownBadge
                  : catchUpThreadBadge(entry.thread);
              return (
                <MenuRadioItem key={entry.threadId} value={entry.threadId}>
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <CatchUpRange
                        from={isoOf(entry.window.from)}
                        to={isoOf(entry.window.to)}
                        timeZone={timeZone}
                      />
                    </span>
                    {badge === null ? null : <CatchUpStateBadge badge={badge} />}
                  </span>
                </MenuRadioItem>
              );
            })}
          </MenuRadioGroup>
        )}
      </MenuPopup>
    </Menu>
  );
}

/** What the page shows in place of a report: nothing picked yet, still loading, or gone. */
function NoRun({
  picked,
  isPending,
  error,
}: {
  picked: boolean;
  isPending: boolean;
  error: string | null;
}) {
  if (!picked) {
    return (
      <StateMessage>
        <T>No catch-ups yet. Pick a time window and press Generate.</T>
      </StateMessage>
    );
  }
  if (isPending) {
    return (
      <Empty>
        <Spinner size="lg" tone="muted" />
      </Empty>
    );
  }
  return (
    <StateMessage>
      {error ?? <T>This catch-up's result is no longer on the server.</T>}
    </StateMessage>
  );
}

function GenerateLabel({ state }: { state: CatchUpGenerateState }) {
  if (state === "collecting") return <T>Collecting…</T>;
  if (state === "summarizing") return <T>Agent running…</T>;
  return <T>Generate</T>;
}

function GenerateButton({
  state,
  blocked,
  reasonId,
  onGenerate,
}: {
  state: CatchUpGenerateState;
  blocked: boolean;
  reasonId: string;
  /** Called with the time of the press. */
  onGenerate: (pressedAt: number) => void;
}) {
  const busy = state !== "idle";
  // Not disabled while a run is at work: a disabled button fades, and this one stays lit.
  return (
    <Button
      size="sm"
      aria-busy={busy || undefined}
      aria-disabled={(!busy && blocked) || undefined}
      aria-describedby={busy || !blocked ? undefined : reasonId}
      onClick={() => {
        if (!busy && !blocked) onGenerate(Date.now());
      }}
    >
      {busy ? <Spinner /> : <PlayIcon aria-hidden />}
      <GenerateLabel state={state} />
    </Button>
  );
}

function CatchUpWorkspace({
  environmentId,
  environmentName,
  scratchWorkspaceRoot,
  result,
}: {
  environmentId: EnvironmentId;
  environmentName: string;
  scratchWorkspaceRoot: string | undefined;
  result: CatchUpReady;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const reasonId = useId();
  const timeZone = resolveCatchUpTimeZone(
    useEnvironmentSettings(environmentId, (settings) => settings.catchUp.timeZone),
  );
  const [preset, setPreset] = useState<CatchUpPreset>("sinceLast");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const nowMinute = useNowMinute();
  const windowOf = (picked: CatchUpPreset, now: number) =>
    resolveCatchUpWindow({
      preset: picked,
      now,
      timeZone,
      coveredTo: result.coveredTo,
      customFrom: custom.from,
      customTo: custom.to,
    });
  const shownAt = Date.parse(`${nowMinute}:00Z`);
  const timeWindow = windowOf(preset, shownAt);
  const startOf = (picked: CatchUpPreset) => {
    const presetWindow = picked === "custom" ? null : windowOf(picked, shownAt);
    return presetWindow === null ? null : isoOf(presetWindow.from);
  };
  // A preset fills the two inputs with its window; editing one makes the window a custom one.
  const inputs =
    preset === "custom" || timeWindow === null
      ? custom
      : {
          from: formatCatchUpInput(timeWindow.from, timeZone),
          to: formatCatchUpInput(timeWindow.to, timeZone),
        };
  const edit = (next: Partial<typeof custom>) => {
    setCustom({ ...inputs, ...next });
    setPreset("custom");
  };
  const pick = (next: CatchUpPreset) => {
    if (next === "custom") setCustom(inputs);
    setPreset(next);
  };
  const openSettings = () =>
    void navigate({
      to: "/settings/source-control",
      search: { machine: environmentId },
      hash: "catch-up",
    });

  const starter = useStartCatchUp(environmentId);
  const [chosenThreadId, setChosenThreadId] = useState<ThreadId | null>(null);
  const threads = useQuietThreadShells().filter((thread) => thread.environmentId === environmentId);
  const history = listCatchUpHistory(threads, starter.startedThreadId);
  const shownThreadId = resolveShownCatchUp({
    history,
    chosenThreadId,
    startedThreadId: starter.startedThreadId,
  });
  const shownThread = threads.find((thread) => thread.id === shownThreadId) ?? null;
  const shown = useCatchUpRun({ environmentId, threadId: shownThreadId, thread: shownThread });

  const model = useScratchThreadModel(environmentId, scratchWorkspaceRoot);
  const modelSelection =
    model !== null && canRunMyWorkReview(model.driver) ? model.selection : null;
  const canStart = useAtomValue(catchUpEnvironment.start.permissionAtom(environmentId));
  const block = resolveCatchUpBlock({
    canStart,
    canRunModel: modelSelection !== null,
    problems: result.problems,
    window: timeWindow,
  });
  const generateState = resolveCatchUpGenerateState({
    // A run started here is at work until the server says where it stands.
    starting:
      starter.starting ||
      (starter.startedThreadId !== null &&
        shownThreadId === starter.startedThreadId &&
        shown.run === null &&
        shown.isPending),
    run: shown.run,
  });
  // A preset's "now" is the press, not the minute the page last drew.
  const generate = async (pressedAt: number) => {
    if (modelSelection === null) return;
    const clicked = windowOf(preset, pressedAt);
    if (clicked === null || catchUpWindowProblem(clicked) !== null) return;
    // What was picked, apart from the moment of the press: a retry of the same pick is the same run.
    const selection = catchUpSelection({
      preset,
      coveredTo: result.coveredTo,
      customFrom: custom.from,
      customTo: custom.to,
    });
    const threadId = await starter.start(selection, clicked, modelSelection);
    if (threadId !== null) setChosenThreadId(threadId);
  };

  return (
    <CatchUpShell
      toolbar={
        <div className="shrink-0 border-b px-5 py-2.5 sm:px-6">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-1.5">
            {/* One line: the picker's text shortens first. Only a phone-width page wraps. */}
            <div className="flex flex-wrap items-center gap-2 @md/catch-up:flex-nowrap">
              <CatchUpWindowPicker
                preset={preset}
                starts={{
                  sinceLast: startOf("sinceLast"),
                  lastNight: startOf("lastNight"),
                  weekend: startOf("weekend"),
                  custom: null,
                }}
                range={
                  timeWindow === null
                    ? null
                    : { from: isoOf(timeWindow.from), to: isoOf(timeWindow.to) }
                }
                problem={catchUpWindowProblem(timeWindow)}
                inputs={inputs}
                timeZone={timeZone}
                onPreset={pick}
                onEdit={edit}
              />
              {/* One group, so Generate never wraps to a line of its own. */}
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <HistoryMenu
                  history={history}
                  shownThreadId={shownThreadId}
                  shownBadge={shown.run === null ? null : catchUpRunBadge(shown.run)}
                  timeZone={timeZone}
                  onPick={setChosenThreadId}
                />
                <Button variant="outline" size="sm" onClick={openSettings}>
                  <T>Settings</T>
                </Button>
                <GenerateButton
                  state={generateState}
                  blocked={block !== null}
                  reasonId={reasonId}
                  onGenerate={(pressedAt) => void generate(pressedAt)}
                />
              </div>
            </div>
            {generateState !== "idle" || block === null ? null : (
              // A standing explanation that changes as dates are typed, so it is not an alert.
              <Alert variant="warning" size="compact" role="status">
                <TriangleAlertIcon />
                <AlertDescription id={reasonId}>
                  <BlockReason block={block} environmentName={environmentName} />
                </AlertDescription>
                {block.kind === "problems" ? (
                  <AlertAction>
                    <Button variant="outline" size="xs" onClick={openSettings}>
                      {gt`Open settings`}
                    </Button>
                  </AlertAction>
                ) : null}
              </Alert>
            )}
          </div>
        </div>
      }
    >
      {shown.run === null ? (
        <NoRun picked={shownThreadId !== null} isPending={shown.isPending} error={shown.error} />
      ) : (
        <CatchUpReport
          run={shown.run}
          onOpenThread={
            shownThread === null
              ? null
              : () =>
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(scopeThreadRef(environmentId, shownThread.id)),
                  })
          }
        />
      )}
    </CatchUpShell>
  );
}

function CatchUpEnvironmentPage({ environmentId }: { environmentId: EnvironmentId }) {
  const environment = useEnvironment(environmentId);
  const environmentName = environment?.label ?? environmentId;
  const serverConfig = environment?.serverConfig ?? null;
  const supported =
    serverConfig === null ? null : serverConfig.environment.capabilities.catchUp === true;
  const enabled = useEnvironmentSettings(environmentId, (settings) => settings.catchUp.enabled);
  const reads = supported === true && enabled;
  const query = useEnvironmentQuery(reads ? catchUpEnvironment.get(environmentId) : null);
  const view = resolveCatchUpViewState({
    supported,
    enabled,
    result: query.data,
    error: query.error,
  });

  if (view.kind === "ready") {
    return (
      <CatchUpWorkspace
        environmentId={environmentId}
        environmentName={environmentName}
        scratchWorkspaceRoot={serverConfig?.scratchWorkspaceRoot}
        result={view.result}
      />
    );
  }
  return (
    <CatchUpShell>
      {view.kind === "loading" ? (
        <Empty>
          <Spinner size="lg" tone="muted" />
        </Empty>
      ) : null}
      {view.kind === "unsupported" ? (
        <StateMessage>
          <T>This environment's server does not support Catch up. Update it to use this page.</T>
        </StateMessage>
      ) : null}
      {view.kind === "turnOn" ? (
        <TurnOnCard environmentId={environmentId} environmentName={environmentName} />
      ) : null}
      {view.kind === "failed" ? <StateMessage>{view.message}</StateMessage> : null}
    </CatchUpShell>
  );
}

export function CatchUpPage() {
  const environmentId = useCatchUpEnvironmentId();
  if (environmentId === null) {
    return (
      <CatchUpShell>
        <StateMessage>
          <T>Connect to an environment to catch up.</T>
        </StateMessage>
      </CatchUpShell>
    );
  }
  return <CatchUpEnvironmentPage key={environmentId} environmentId={environmentId} />;
}
