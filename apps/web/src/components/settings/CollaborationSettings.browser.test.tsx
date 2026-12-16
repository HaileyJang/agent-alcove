import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { createModelCapabilities, createModelSelection } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { CollaborationPartnerControl } from "./CollaborationSettings";

const codex = ProviderDriverKind.make("codex");
const codexId = ProviderInstanceId.make("codex");
const claudeId = ProviderInstanceId.make("claudeAgent");

function provider(
  instanceId: ProviderInstanceId,
  driver: string,
  models: ReadonlyArray<{ slug: string; efforts: ReadonlyArray<string> }>,
): ServerProvider {
  return {
    instanceId,
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: models.map(({ slug, efforts }) => ({
      slug,
      name: slug,
      isCustom: false,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Reasoning",
            type: "select" as const,
            options: efforts.map((id, index) => ({
              id,
              label: `${id} effort`,
              ...(index === 0 ? { isDefault: true } : {}),
            })),
          },
          { id: "fastMode", label: "Fast mode", type: "boolean" as const },
        ],
      }),
    })),
    slashCommands: [],
    skills: [],
  };
}

const entries = deriveProviderInstanceEntries([
  provider(codexId, "codex", [
    { slug: "large", efforts: ["medium", "low", "high"] },
    { slug: "small", efforts: ["low", "medium"] },
  ]),
  provider(claudeId, "claudeAgent", [{ slug: "other", efforts: ["low"] }]),
]);
const modelOptionsByInstance = new Map([
  [
    codexId,
    [
      { slug: "large", name: "Large model" },
      { slug: "small", name: "Small model" },
    ],
  ],
  [claudeId, [{ slug: "other", name: "Other provider model" }]],
]);

function Partner() {
  const [selection, setSelection] = useState<ModelSelection>(
    createModelSelection(codexId, "large", [
      { id: "reasoningEffort", value: "high" },
      { id: "fastMode", value: true },
    ]),
  );
  return (
    <>
      <output aria-label="Saved partner">{JSON.stringify(selection)}</output>
      <CollaborationPartnerControl
        environmentId={null}
        driver={codex}
        selection={selection}
        mixed={false}
        entries={entries}
        modelOptionsByInstance={modelOptionsByInstance}
        modelLabel="Codex partner model"
        effortLabel="Codex partner effort"
        onChange={setSelection}
      />
    </>
  );
}

it("saves a Collaboration partner as one provider's model and its effort, nothing else", async () => {
  await using screen = await render(<Partner />);
  const saved = screen.getByRole("status", { name: "Saved partner" });
  const model = page.getByRole("button", { name: "Codex partner model" });
  const effort = page.getByRole("combobox", { name: "Codex partner effort" });

  await expect.element(model).toHaveTextContent("Large model");
  await expect.element(effort).toHaveTextContent("high effort");
  await expect.element(page.getByText("Fast mode")).not.toBeInTheDocument();

  await model.click();
  await expect.element(page.getByRole("option", { name: /Small model/ })).toBeVisible();
  await expect
    .element(page.getByRole("option", { name: /Other provider model/ }))
    .not.toBeInTheDocument();
  await page.getByRole("option", { name: /Small model/ }).click();
  // The small model has no high effort, so it starts at its own default.
  await expect
    .element(saved)
    .toHaveTextContent(JSON.stringify(createModelSelection(codexId, "small")));
  await expect.element(effort).toHaveTextContent("low effort");

  await effort.click();
  await page.getByRole("option", { name: "medium effort" }).click();
  await expect
    .element(saved)
    .toHaveTextContent(
      JSON.stringify(
        createModelSelection(codexId, "small", [{ id: "reasoningEffort", value: "medium" }]),
      ),
    );
});
