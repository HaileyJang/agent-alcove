import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { canCollaborateOn, collaborationPartner } from "./collaboration.ts";

it.each([
  ["plain text", "review the retry logic", true],
  ["a path that opens the message", "/src/a.ts needs a look", true],
  ["a slash command", "/review", false],
  ["a slash command with arguments", "/review the last commit", false],
  ["a slash command after leading whitespace", "  /review", false],
])("a provider's own command never collaborates: %s", (_label, text, expected) => {
  expect(canCollaborateOn(text)).toBe(expected);
});

it("pairs Claude with the Codex setting, Codex with the Claude setting, and nobody else", () => {
  const settings = {
    collaborationCodexModelSelection: {
      instanceId: ProviderInstanceId.make("codex-work"),
      model: "codex-model",
    },
    collaborationClaudeModelSelection: {
      instanceId: ProviderInstanceId.make("claude-work"),
      model: "claude-model",
    },
  };
  expect(collaborationPartner(ProviderDriverKind.make("claudeAgent"), settings)).toEqual({
    driver: "codex",
    selection: settings.collaborationCodexModelSelection,
  });
  expect(collaborationPartner(ProviderDriverKind.make("codex"), settings)).toEqual({
    driver: "claudeAgent",
    selection: settings.collaborationClaudeModelSelection,
  });
  expect(collaborationPartner(ProviderDriverKind.make("opencode"), settings)).toBeNull();
});
