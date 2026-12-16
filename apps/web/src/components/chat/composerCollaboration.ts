import type { ProviderDriverKind } from "@t3tools/contracts";
import { collaborationPartner, type CollaborationSettings } from "@t3tools/shared/collaboration";

import type { ProviderInstanceEntry } from "../../providerInstances";

/** Why a message from this composer cannot be worked out with a partner. */
export type ComposerCollaborationBlock = "lead" | "multiple-models" | "codex" | "claude";

export interface ComposerCollaborationState {
  /** The toggle as the user left it; it keeps showing while Collaboration is unavailable. */
  readonly on: boolean;
  readonly block: ComposerCollaborationBlock | null;
  /** What a send carries: on, and able to run. */
  readonly sends: boolean;
}

/** The Collaboration toggle for this composer, or null where the server cannot run it. */
export function resolveComposerCollaboration(input: {
  readonly supported: boolean;
  readonly on: boolean;
  readonly leadDriver: ProviderDriverKind;
  /** A multiple-model start opens one thread per model, each without a partner. */
  readonly multipleModels: boolean;
  readonly settings: CollaborationSettings;
  /** Project-aware entries, so a provider turned off for this project counts as missing. */
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
}): ComposerCollaborationState | null {
  if (!input.supported) return null;
  const partner = collaborationPartner(input.leadDriver, input.settings);
  const block = ((): ComposerCollaborationBlock | null => {
    if (partner === null) return "lead";
    if (input.multipleModels) return "multiple-models";
    const entry = input.providerInstanceEntries.find(
      (candidate) => candidate.instanceId === partner.selection.instanceId,
    );
    const usable =
      entry !== undefined &&
      entry.enabled &&
      entry.isAvailable &&
      entry.driverKind === partner.driver;
    return usable ? null : partner.driver === "codex" ? "codex" : "claude";
  })();
  return { on: input.on, block, sends: input.on && block === null };
}
