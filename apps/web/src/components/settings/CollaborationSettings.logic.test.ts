import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities, createModelSelection } from "@t3tools/shared/model";
import { describe, expect, it } from "vite-plus/test";

import {
  partnerEffort,
  pickPartnerSelection,
  withPartnerEffort,
} from "./CollaborationSettings.logic";

const codex = ProviderDriverKind.make("codex");
const codexId = ProviderInstanceId.make("codex");

function model(slug: string, efforts: ReadonlyArray<string>): ServerProviderModel {
  return {
    slug,
    name: slug,
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        ...(efforts.length === 0
          ? []
          : [
              {
                id: "reasoningEffort",
                label: "Reasoning",
                type: "select" as const,
                options: efforts.map((id, index) => ({
                  id,
                  label: id,
                  ...(index === 0 ? { isDefault: true } : {}),
                })),
              },
            ]),
        { id: "fastMode", label: "Fast mode", type: "boolean" as const },
      ],
    }),
  };
}

const models = [
  model("large", ["medium", "low", "high"]),
  model("small", ["low", "medium"]),
  model("plain", []),
];
const saved = createModelSelection(codexId, "large", [
  { id: "reasoningEffort", value: "high" },
  { id: "fastMode", value: true },
]);

describe("Collaboration partner selection", () => {
  it("offers a model's effort and nothing else, at the saved level or the model's default", () => {
    expect(partnerEffort({ driver: codex, models, selection: saved })).toEqual({
      optionId: "reasoningEffort",
      choices: [
        expect.objectContaining({ id: "medium" }),
        expect.objectContaining({ id: "low" }),
        expect.objectContaining({ id: "high" }),
      ],
      value: "high",
    });
    expect(
      partnerEffort({ driver: codex, models, selection: { ...saved, model: "small" } })?.value,
    ).toBe("low");
    expect(partnerEffort({ driver: codex, models, selection: { model: "plain" } })).toBeNull();
    expect(partnerEffort({ driver: codex, models, selection: { model: "unlisted" } })).toBeNull();
  });

  it.each([
    { to: "large", options: [{ id: "reasoningEffort", value: "high" }] },
    { to: "small", options: undefined },
    { to: "plain", options: undefined },
    { to: "unlisted", options: undefined },
  ])("keeps the saved effort on $to only where that model offers it", ({ to, options }) => {
    expect(
      pickPartnerSelection({
        current: saved,
        instanceId: codexId,
        model: to,
        driver: codex,
        models,
      }),
    ).toEqual(createModelSelection(codexId, to, options));
  });

  it("saves a new effort without the traits the row does not offer", () => {
    expect(withPartnerEffort(saved, "reasoningEffort", "low")).toEqual(
      createModelSelection(codexId, "large", [{ id: "reasoningEffort", value: "low" }]),
    );
  });
});
