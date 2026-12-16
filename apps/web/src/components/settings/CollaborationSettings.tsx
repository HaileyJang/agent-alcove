import {
  ProviderDriverKind,
  type EnvironmentId,
  type ModelSelection,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { useNavigate } from "@tanstack/react-router";
import * as Equal from "effect/Equal";
import { T, useGT, useMessages } from "gt-react";

import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor, type ProviderInstanceEntry } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import type { ModelEsque } from "../chat/providerIconUtils";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import {
  partnerEffort,
  pickPartnerSelection,
  withPartnerEffort,
} from "./CollaborationSettings.logic";
import { providerNote } from "./ProjectDefaultsSettings.logic";
import { useSearchableSetting } from "./settingsSearch";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useScopedModelDisabledReason } from "./useScopedModelAvailability";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const CODEX = ProviderDriverKind.make("codex");
const CLAUDE = ProviderDriverKind.make("claudeAgent");

type PartnerSettingKey = "collaborationCodexModelSelection" | "collaborationClaudeModelSelection";

/** One partner's model and effort pickers, apart from the row so a test can drive them. */
export function CollaborationPartnerControl(props: {
  readonly environmentId: EnvironmentId | null;
  readonly driver: ProviderDriverKind;
  readonly selection: ModelSelection;
  /** The saved values differ across the selected environments, so none of them is shown. */
  readonly mixed: boolean;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  readonly modelLabel: string;
  readonly effortLabel: string;
  readonly getModelDisabledReason?: (
    instanceId: ProviderInstanceId,
    model: string,
  ) => string | null;
  readonly onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  readonly onChange: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const entry = props.entries.find(
    (candidate) => candidate.instanceId === props.selection.instanceId,
  );
  const effort =
    props.mixed || !entry?.enabled || !entry.isAvailable
      ? null
      : partnerEffort({ driver: props.driver, models: entry.models, selection: props.selection });

  return (
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
      <ProviderModelPicker
        environmentId={props.environmentId}
        activeInstanceId={props.selection.instanceId}
        model={props.selection.model}
        lockedProvider={props.driver}
        instanceEntries={props.entries}
        modelOptionsByInstance={props.modelOptionsByInstance}
        triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
        triggerAriaLabel={props.modelLabel}
        {...(props.mixed
          ? { triggerLabel: gt({ context: "values differ across targets" })`Mixed` }
          : {})}
        {...(props.getModelDisabledReason
          ? { getModelDisabledReason: props.getModelDisabledReason }
          : {})}
        {...(props.onOpenProviderSetup ? { onOpenProviderSetup: props.onOpenProviderSetup } : {})}
        onInstanceModelChange={(instanceId, model) =>
          props.onChange(
            pickPartnerSelection({
              current: props.mixed ? null : props.selection,
              instanceId,
              model,
              driver: props.driver,
              models:
                props.entries.find((candidate) => candidate.instanceId === instanceId)?.models ??
                [],
            }),
          )
        }
      />
      {effort !== null && effort.choices.length > 0 ? (
        <Select
          value={effort.value}
          onValueChange={(value) => {
            if (value !== null) {
              props.onChange(withPartnerEffort(props.selection, effort.optionId, value));
            }
          }}
        >
          <SelectTrigger size="sm" className="w-auto min-w-0" aria-label={props.effortLabel}>
            <SelectValue>
              {(value: string | null) =>
                effort.choices.find((choice) => choice.id === value)?.label ?? value
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {effort.choices.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
    </div>
  );
}

function CollaborationPartnerRow(props: {
  readonly driver: ProviderDriverKind;
  readonly settingKey: PartnerSettingKey;
  readonly searchId: "collaboration-codex-partner" | "collaboration-claude-partner";
  readonly description: string;
  readonly modelLabel: string;
  readonly effortLabel: string;
  readonly resetLabel: string;
  readonly notSavedTitle: string;
}) {
  const setting = useSearchableSetting();
  const m = useMessages();
  const navigate = useNavigate();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { environment, connectedEnvironments, target } = useSettingsScope();
  const providersByEnvironment = useEnvironmentProviders();
  const environmentId = environment?.environmentId ?? null;
  const providers =
    (environment?.serverConfig
      ? providersByEnvironment.get(environment.environmentId)
      : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, target?.projectId ?? null);
  const selection = settings[props.settingKey];
  const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
  const mixed = useScopedSettingsMixed([props.settingKey]);
  const modelDisabledReason = useScopedModelDisabledReason(settings, entries);
  const hasServerTargets = connectedEnvironments.length > 0;
  const isDirty = !Equal.equals(selection, DEFAULT_UNIFIED_SETTINGS[props.settingKey]);

  const save = (next: ModelSelection) => {
    const reason = modelDisabledReason(next.instanceId, next.model);
    if (reason) {
      toastManager.add({ type: "error", title: props.notSavedTitle, description: reason });
      return;
    }
    updateSettings({ [props.settingKey]: next });
  };

  return (
    <SettingsRow
      serverScoped
      settingKeys={[props.settingKey]}
      mixed={mixed}
      {...setting(props.searchId)}
      description={props.description}
      status={
        !hasServerTargets || mixed || (entry?.enabled && entry.isAvailable)
          ? null
          : providerNote(entry, m)
      }
      resetAction={
        hasServerTargets && (mixed || isDirty) ? (
          <SettingResetButton
            ariaLabel={props.resetLabel}
            onClick={() =>
              updateSettings({ [props.settingKey]: DEFAULT_UNIFIED_SETTINGS[props.settingKey] })
            }
          />
        ) : null
      }
      control={
        hasServerTargets ? (
          <CollaborationPartnerControl
            environmentId={environmentId}
            driver={props.driver}
            selection={selection}
            mixed={mixed}
            entries={entries}
            modelOptionsByInstance={getCustomModelOptionsByInstance(
              settings,
              providers,
              selection.instanceId,
              selection.model,
            )}
            modelLabel={props.modelLabel}
            effortLabel={props.effortLabel}
            getModelDisabledReason={modelDisabledReason}
            {...(environmentId
              ? {
                  onOpenProviderSetup: (instanceId: ProviderInstanceId) => {
                    void navigate({
                      to: "/settings/providers",
                      search: { environmentId, instanceId },
                    });
                  },
                }
              : {})}
            onChange={save}
          />
        ) : (
          <span className="text-sm text-muted-foreground">
            <T>Connect an environment to choose its partner.</T>
          </span>
        )
      }
    />
  );
}

/** The partner each lead works with when Collaboration is on for a message. */
export function CollaborationSettingsSection() {
  const gt = useGT();
  return (
    <SettingsSection
      id="collaboration"
      title={gt`Collaboration`}
      description={gt`When Collaboration is on for a message, the agent you are talking to works with a partner on the other provider, and they agree on one answer.`}
    >
      <CollaborationPartnerRow
        driver={CODEX}
        settingKey="collaborationCodexModelSelection"
        searchId="collaboration-codex-partner"
        description={gt`The Codex model and effort that joins when Claude leads.`}
        modelLabel={gt`Codex partner model`}
        effortLabel={gt`Codex partner effort`}
        resetLabel={gt`Reset Codex partner to default`}
        notSavedTitle={gt`Codex partner not saved`}
      />
      <CollaborationPartnerRow
        driver={CLAUDE}
        settingKey="collaborationClaudeModelSelection"
        searchId="collaboration-claude-partner"
        description={gt`The Claude model and effort that joins when Codex leads.`}
        modelLabel={gt`Claude partner model`}
        effortLabel={gt`Claude partner effort`}
        resetLabel={gt`Reset Claude partner to default`}
        notSavedTitle={gt`Claude partner not saved`}
      />
    </SettingsSection>
  );
}
