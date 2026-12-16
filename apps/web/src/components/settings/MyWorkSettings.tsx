import { T, useGT } from "gt-react";
import { useRef } from "react";

import { Textarea } from "../ui/textarea";
import { ScopedSwitch } from "./ScopedSwitch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const EXCLUSION_KEYS = ["myWorkPullRequestExcludes"] as const;
const EXAMPLE_RULES = "renovate\nauthor:dependabot\nbranch:release/";

export function MyWorkSettingsSection() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { scope, environment, targets } = useSettingsScope();
  const mixed = useScopedSettingsMixed(EXCLUSION_KEYS);
  const editedKey = useRef<string | null>(null);
  const gt = useGT();
  // The lists belong to the account signed in on the environment; a project has nothing to override.
  if (scope.kind === "project" || scope.kind === "checkout") return null;
  if (environment?.serverConfig?.environment.capabilities.myWork !== true) return null;
  const exclusions = searchableSetting("my-work-pr-exclusions");
  const saved = settings.myWorkPullRequestExcludes.join("\n");
  const scopeKey = targets.map((target) => target.environmentId).join(",");
  const inputKey = `${scopeKey}:${mixed}:${saved}`;
  return (
    <SettingsSection title={gt`My work`} hideTitle>
      <SettingsRow
        serverScoped
        {...searchableSetting("my-work")}
        settingKeys={["myWorkEnabled"]}
        description={gt`Show your assigned Jira work and review requests on the My work page. Everyone who can view this environment sees them.`}
        control={
          <ScopedSwitch
            settingKeys={["myWorkEnabled"]}
            checked={settings.myWorkEnabled}
            onCheckedChange={(checked) => updateSettings({ myWorkEnabled: Boolean(checked) })}
            aria-label={gt`My work`}
          />
        }
      />
      <SettingsRow
        serverScoped
        {...exclusions}
        settingKeys={EXCLUSION_KEYS}
        mixed={mixed}
        description={
          <T>
            My work hides matching PRs. Review factory skips them and stops queued and active
            reviews. Remove a line to include those PRs again.
          </T>
        }
      >
        <div className="mt-3 max-w-2xl pb-3.5">
          <Textarea
            key={inputKey}
            aria-label={exclusions.title}
            rows={3}
            autoCapitalize="none"
            spellCheck={false}
            defaultValue={mixed ? "" : saved}
            placeholder={
              mixed ? gt({ context: "values differ across targets" })`Mixed` : EXAMPLE_RULES
            }
            onChange={() => {
              editedKey.current = inputKey;
            }}
            onBlur={(event) => {
              if (editedKey.current !== inputKey) return;
              editedKey.current = null;
              const rules = event.target.value
                .split("\n")
                .map((line) => line.trim())
                .filter(Boolean);
              if (mixed || rules.join("\n") !== saved) {
                updateSettings({ myWorkPullRequestExcludes: rules });
              }
            }}
          />
          <p className="mt-2 text-xs text-muted-foreground">
            <T>
              Each line matches text regardless of case. Search all fields or use{" "}
              <code>author:</code>, <code>title:</code>, <code>repo:</code> or <code>branch:</code>{" "}
              (source branch). For one PR, use <code>pr:workspace/repo#123</code>.
            </T>
          </p>
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
