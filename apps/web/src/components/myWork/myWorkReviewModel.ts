import type {
  ModelSelection,
  ProjectId,
  ProviderDriverKind,
  ServerProvider,
  ServerSettings,
} from "@t3tools/contracts";
import {
  type LegacyProjectSettingsFields,
  resolveProjectSettings,
} from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";

import {
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "~/providerInstances";

export interface NewThreadModel {
  readonly selection: ModelSelection;
  readonly driver: ProviderDriverKind;
}

/**
 * The model a new thread in the project would start with, picked as `seedDraftModelSelection`
 * picks it: the project's default (or its usage-limit fallback), else the model the user last
 * chose, else the first usable provider's. A choice the project cannot run gives way to the last.
 */
export function resolveNewThreadModel(input: {
  readonly settings: ServerSettings;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly project: ({ readonly id: ProjectId } & LegacyProjectSettingsFields) | null;
  readonly stickySelection: ModelSelection | null;
  readonly now: number;
}): NewThreadModel | null {
  const { settings, providers, project, stickySelection } = input;
  const projectId = project?.id ?? null;
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const usableEntry = (selection: ModelSelection | null) =>
    entries.find(
      (entry) => entry.instanceId === selection?.instanceId && entry.enabled && entry.isAvailable,
    );
  const automatic = () =>
    resolveProjectDefaultProviderModelSelection(providers, settings, projectId);
  const configured =
    resolveProjectSettings(settings, projectId, project).settings.defaultModelSelection ?? null;
  const resolution = resolveNewThreadModelSelection({
    defaultSelection: configured ?? (stickySelection === null ? automatic() : null),
    fallbackSelection: settings.fallbackModelSelection ?? null,
    providers,
    settings,
    projectId,
    now: input.now,
  });
  const chosen = resolution.fallback
    ? resolution.selection
    : (configured ?? stickySelection ?? automatic());
  const selection = usableEntry(chosen) ? chosen : automatic();
  const entry = usableEntry(selection);
  return selection && entry ? { selection, driver: entry.driverKind } : null;
}
