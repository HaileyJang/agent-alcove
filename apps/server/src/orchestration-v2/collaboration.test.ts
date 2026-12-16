import { ProviderDriverKind, ProviderInstanceId, type RuntimeMode } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";

import { collaborationInstructions } from "./collaboration.ts";

const settings = {
  collaborationCodexModelSelection: {
    instanceId: ProviderInstanceId.make("codex-work"),
    model: "codex-model",
    options: [{ id: "reasoningEffort", value: "high" }],
  },
  collaborationClaudeModelSelection: {
    instanceId: ProviderInstanceId.make("claude-work"),
    model: "claude-model",
  },
};
const instructions = (lead: string, leadRuntimeMode: RuntimeMode = "full-access") =>
  collaborationInstructions({
    leadDriver: ProviderDriverKind.make(lead),
    leadRuntimeMode,
    settings,
  });

it("names the partner the settings chose, as the target the lead passes to delegate_task", () => {
  const forClaude = instructions("claudeAgent");
  assert.isTrue(forClaude.startsWith("## Collaboration\n"));
  assert.include(
    forClaude,
    '`target: {"providerInstanceId":"codex-work","driverKind":"codex","model":"codex-model","options":{"reasoningEffort":"high"}}`',
  );
  // A selection without options leaves the partner on its model's defaults.
  assert.include(
    instructions("codex"),
    '`target: {"providerInstanceId":"claude-work","driverKind":"claudeAgent","model":"claude-model"}`',
  );
});

it("asks for auto access only for a Codex partner under a full-access lead", () => {
  assert.include(instructions("claudeAgent", "full-access"), '`runtimeMode: "auto"`');
  // Any narrower lead mode is inherited: naming `auto` there would ask for more than the lead has.
  for (const mode of ["approval-required", "auto-accept-edits", "auto"] as const) {
    assert.notInclude(instructions("claudeAgent", mode), "runtimeMode");
  }
  assert.notInclude(instructions("codex", "full-access"), "runtimeMode");
});

it("tells a lead that has no partner to answer alone and say so", () => {
  const alone = instructions("opencode");
  assert.isTrue(alone.startsWith("## Collaboration\n"));
  assert.include(alone, "only runs when Claude or Codex leads");
  assert.notInclude(alone, "delegate_task");
});
