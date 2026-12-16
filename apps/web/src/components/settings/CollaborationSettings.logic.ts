import {
  getDescriptorStringValue,
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type {
  ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProviderModel,
} from "@t3tools/contracts";
import { createModelSelection, getProviderOptionDescriptors } from "@t3tools/shared/model";

import { getProviderModelCapabilities } from "../../providerModels";

export interface PartnerEffort {
  /** The model's own id for its effort option, such as `reasoningEffort` or `effort`. */
  readonly optionId: string;
  readonly choices: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  /** The saved level when the model offers it, otherwise the model's default. */
  readonly value: string | null;
}

/** A partner model's effort choice. Null when the model has none or its provider does not list it. */
export function partnerEffort(input: {
  readonly driver: ProviderDriverKind;
  readonly models: ReadonlyArray<ServerProviderModel>;
  readonly selection: Pick<ModelSelection, "model" | "options">;
}): PartnerEffort | null {
  const descriptor = getProviderOptionDescriptors({
    caps: getProviderModelCapabilities(input.models, input.selection.model, input.driver),
    selections: input.selection.options,
  }).find(isReasoningSelect);
  if (descriptor === undefined) return null;
  return {
    optionId: descriptor.id,
    choices: selectableProviderOptionChoices(descriptor),
    value: getDescriptorStringValue(descriptor),
  };
}

/** A partner holds a model and that model's effort only. A level the new model lacks is dropped. */
export function pickPartnerSelection(input: {
  readonly current: ModelSelection | null;
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly driver: ProviderDriverKind;
  readonly models: ReadonlyArray<ServerProviderModel>;
}): ModelSelection {
  const effort = partnerEffort({
    driver: input.driver,
    models: input.models,
    selection: { model: input.model },
  });
  const saved = input.current?.options?.find(
    (option) =>
      option.id === effort?.optionId && effort.choices.some((choice) => choice.id === option.value),
  );
  return createModelSelection(input.instanceId, input.model, saved ? [saved] : undefined);
}

export function withPartnerEffort(
  selection: ModelSelection,
  optionId: string,
  value: string,
): ModelSelection {
  return createModelSelection(selection.instanceId, selection.model, [{ id: optionId, value }]);
}
