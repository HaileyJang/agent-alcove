import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  ProjectId,
  RunId,
  ThreadId,
  type ThreadLinkedPullRequest,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { render } from "../../test/render";
import { selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { useProactivePanels } from "./useProactivePanels";

type Input = Parameters<typeof useProactivePanels>[0];

const threadRef = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("parent"));
const base: Input = {
  threadRef,
  enabled: true,
  settingsHydrated: true,
  threadDetailLoading: false,
  runningTurnId: null,
  latestRun: null,
  latestRunSettled: false,
  turnDiffSummaries: [],
  isGitRepo: true,
  linkedPullRequest: null,
  hasLinkedPullRequestDetail: false,
  pullRequestsKey: null,
  pullRequestsCapabilityKnown: true,
  supportsPullRequests: true,
  pullRequestsSurfaceAvailable: false,
  visiblePullRequestCount: 0,
  hasActiveSubagents: false,
  onDiffPanelOpen: undefined,
};

function Harness(props: { readonly input: Partial<Input> }) {
  useProactivePanels({ ...base, ...props.input });
  return null;
}

const activePanel = () =>
  selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef);

it("opens the linked pull request once the spawned agent that held it back finishes", async () => {
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  const linkedPullRequest: ThreadLinkedPullRequest = {
    projectId: ProjectId.make("project"),
    repository: "acme/widgets",
    number: 7,
    url: "https://github.com/acme/widgets/pull/7",
  };
  const linked = {
    linkedPullRequest,
    hasLinkedPullRequestDetail: true,
    pullRequestsKey: "acme/widgets#7",
    visiblePullRequestCount: 1,
  };
  await using screen = await render(<Harness input={{ hasActiveSubagents: true }} />);

  await screen.rerender(<Harness input={{ ...linked, hasActiveSubagents: true }} />);
  expect(activePanel()).toBeNull();

  await screen.rerender(<Harness input={{ ...linked, hasActiveSubagents: false }} />);
  expect(activePanel()).toBe("pull-request");
});

it("opens a completed turn's changes once the spawned agent that held them back finishes", async () => {
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  const runId = RunId.make("run-1");
  const file = (path: string) => ({ path, kind: "modified", additions: 1, deletions: 0 });
  const completed = {
    runningTurnId: null,
    latestRun: { runId, status: "completed" },
    latestRunSettled: true,
    turnDiffSummaries: [
      { runId, status: "ready", files: [file("a.ts"), file("b.ts"), file("c.ts")] } as never,
    ],
  };
  await using screen = await render(
    <Harness input={{ runningTurnId: runId, hasActiveSubagents: true }} />,
  );

  await screen.rerender(<Harness input={{ ...completed, hasActiveSubagents: true }} />);
  expect(activePanel()).toBeNull();

  await screen.rerender(<Harness input={{ ...completed, hasActiveSubagents: false }} />);
  expect(activePanel()).toBe("diff");
});
