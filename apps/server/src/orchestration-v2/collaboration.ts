import type { ProviderDriverKind, RuntimeMode } from "@t3tools/contracts";
import { collaborationPartner, type CollaborationSettings } from "@t3tools/shared/collaboration";

const HEADING = "## Collaboration";

/**
 * Appended to the prompt of every turn of a Collaboration request, also one a partner's reply
 * wakes: how the lead works the request out with its partner.
 */
export const collaborationInstructions = (input: {
  readonly leadDriver: ProviderDriverKind;
  readonly leadRuntimeMode: RuntimeMode;
  readonly settings: CollaborationSettings;
}): string => {
  const partner = collaborationPartner(input.leadDriver, input.settings);
  if (partner === null) {
    return [
      HEADING,
      "",
      "The user turned on Collaboration for this request, but it only runs when Claude or Codex leads. Answer on your own, and say that Collaboration did not run and why.",
    ].join("\n");
  }
  const options = Object.fromEntries(
    (partner.selection.options ?? []).map((option) => [option.id, option.value]),
  );
  const target = JSON.stringify({
    providerInstanceId: partner.selection.instanceId,
    driverKind: partner.driver,
    model: partner.selection.model,
    ...(Object.keys(options).length === 0 ? {} : { options }),
  });
  // A managed Codex policy can refuse full access when the session starts, and a partner that
  // only reads and runs tests needs less. Any other lead mode is inherited, so nothing escalates.
  const runtimeMode =
    partner.driver === "codex" && input.leadRuntimeMode === "full-access"
      ? ' `runtimeMode: "auto"`,'
      : "";
  return [
    HEADING,
    "",
    "The user turned on Collaboration for this request, and T3 added this section. Work on the request with a partner agent and give one final answer that the partner has signed off.",
    "",
    `1. Start the partner once with \`delegate_task\`: \`target: ${target}\`, \`isolation: "shared"\`, \`mode: "wait"\`,${runtimeMode} a short \`title\`, and the \`role\` that fits (\`review\`, \`design\`, \`research\` or \`general\`). Use exactly this target. Load the T3 tools first if they are deferred. If you already started a partner for this request, keep using it.`,
    "2. The partner starts with no history, so the opening brief must stand alone: that it is paired with you in a multi-round conversation that ends with its sign-off; the user's request in full; the material it needs, with absolute paths; that it may read files, run read-only commands and run the tests, and does not edit files; and that each of its replies ends with exactly one line, `VERDICT: APPROVED` or `VERDICT: CHANGES NEEDED`. Only a finding that makes the result wrong in practice justifies `CHANGES NEEDED`; everything else goes under \"Notes\". If you have a plan or a draft, include it and ask what is wrong or missing. If the question is open, ask for the partner's own answer first and hold yours back.",
    '3. Send every later round to the same partner: `t3_thread_send` with the returned `childThreadId` and `mode: "auto"`, then `t3_thread_wait` with the returned `runId`. Do not start a second partner. When a wait returns before the partner has replied, follow its `next`; if that ends your turn, the reply wakes you and this section still applies.',
    "4. Answer every point the partner raises: change the result, or say why not. For code, settle the plan before you edit, and after each change ask the partner to re-read the diff and re-run the tests.",
    "5. Stop when the partner approves the final state, or after four rounds beyond the opening exchange. Quote approval only from the partner's own reply to the final state.",
    "",
    "If the partner cannot start, do not switch provider or model and do not use a native subagent. Answer on your own and say that Collaboration did not run and why.",
    "",
    "End your reply with: the result; the partner's final verdict and the partner thread's `link`; what the partner changed; each disagreement and how it was settled; any points still open. If the partner did not approve the final state (it could not start, a round failed, or the rounds ran out), say plainly that there is no sign-off and what is still open.",
  ].join("\n");
};
