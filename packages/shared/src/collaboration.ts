import { ProviderDriverKind, type ModelSelection, type ServerSettings } from "@t3tools/contracts";
import { opensWithSlashCommand } from "./composerTrigger.ts";

const CODEX = ProviderDriverKind.make("codex");
const CLAUDE = ProviderDriverKind.make("claudeAgent");

export type CollaborationSettings = Pick<
  ServerSettings,
  "collaborationCodexModelSelection" | "collaborationClaudeModelSelection"
>;

export interface CollaborationPartner {
  readonly driver: ProviderDriverKind;
  readonly selection: ModelSelection;
}

/** A slash command runs as the provider's own command, so it is never worked out with a partner. */
export const canCollaborateOn = (text: string): boolean => !opensWithSlashCommand(text);

/** Claude pairs with Codex and Codex with Claude; any other lead has no partner. */
export const collaborationPartner = (
  leadDriver: ProviderDriverKind,
  settings: CollaborationSettings,
): CollaborationPartner | null =>
  leadDriver === CLAUDE
    ? { driver: CODEX, selection: settings.collaborationCodexModelSelection }
    : leadDriver === CODEX
      ? { driver: CLAUDE, selection: settings.collaborationClaudeModelSelection }
      : null;
