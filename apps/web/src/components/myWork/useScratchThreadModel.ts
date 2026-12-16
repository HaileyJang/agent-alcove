import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentId, ServerProvider } from "@t3tools/contracts";

import { useComposerDraftStore } from "~/composerDraftStore";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { useProjects } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";

import { resolveNewThreadModel } from "./myWorkReviewModel";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

/** The model a new thread in this environment's "No project" project would start with. */
export function useScratchThreadModel(
  environmentId: EnvironmentId,
  scratchWorkspaceRoot: string | undefined,
) {
  const settings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? NO_PROVIDERS;
  const scratchProject =
    useProjects().find(
      (project) =>
        project.environmentId === environmentId && isScratchProject(project, scratchWorkspaceRoot),
    ) ?? null;
  const stickySelection = useComposerDraftStore((state) =>
    state.stickyActiveProvider === null
      ? null
      : (state.stickyModelSelectionByProvider[state.stickyActiveProvider] ?? null),
  );
  const nowMinute = useNowMinute();
  return resolveNewThreadModel({
    settings,
    providers,
    project: scratchProject,
    stickySelection,
    now: Date.parse(`${nowMinute}:00Z`),
  });
}
