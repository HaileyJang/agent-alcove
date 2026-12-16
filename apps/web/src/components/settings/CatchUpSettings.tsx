import { CatchUpVerbosity } from "@t3tools/contracts";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { useId, useRef, useState } from "react";

import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import {
  type CatchUpTextField,
  formatCatchUpField,
  parseCatchUpField,
} from "./CatchUpSettings.logic";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useSettingsScope } from "./SettingsScopeContext";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const CATCH_UP_KEYS = ["catchUp"] as const;

const VERBOSITY_LABELS: Record<CatchUpVerbosity, string | Msg> = {
  brief: msg({ context: "catch-up report length" })`Brief`,
  standard: msg({ context: "catch-up report length" })`Standard`,
  detailed: msg({ context: "catch-up report length" })`Detailed`,
};

interface FieldCopy {
  readonly field: CatchUpTextField;
  readonly title: string;
  readonly description: string | Msg;
  /** An example of a valid value: an id, a name or an address, the same in every language. */
  readonly example: string;
  /** Set for a list, which takes one entry per line. */
  readonly rows?: number;
}

const FIELDS: ReadonlyArray<FieldCopy> = [
  {
    field: "timeZone",
    title: msg("Time zone"),
    description: msg("The presets and every time shown use this zone. Enter its IANA name."),
    example: "America/New_York",
  },
  {
    field: "slackWorkspaceUrl",
    title: msg("Slack workspace address"),
    description: msg("Links to Slack threads are built on it."),
    example: "https://example.slack.com",
  },
  {
    field: "slackUserId",
    title: msg("Your Slack member ID"),
    description: msg("A mention of it is listed as needing you. Copy it from your Slack profile."),
    example: "U012AB3CD",
  },
  {
    field: "aliases",
    title: msg("Aliases"),
    description: msg`Group handles you answer to, such as ${{ example: "!oncall" }}, one per line. A mention of one counts as a mention of you.`,
    example: "!oncall",
    rows: 3,
  },
  {
    field: "slackChannels",
    title: msg("Slack channels"),
    description: msg`The channels to read, one per line: the channel's ID, its name, and an optional note after ${{ bar: '"|"' }} on what to look for.`,
    example: "C0123456789 team | decisions and asks",
    rows: 4,
  },
  {
    field: "slackIgnoredAuthors",
    title: msg("Ignored Slack authors"),
    description: msg("Display names whose messages are left out, such as bots, one per line."),
    example: "Deploy Bot",
    rows: 3,
  },
  {
    field: "repos",
    title: msg("Bitbucket repositories"),
    description: msg`The repositories whose pull requests are listed, one per line as ${{ form: "workspace/repo" }}.`,
    example: "acme/widgets",
    rows: 3,
  },
  {
    field: "pullRequestExcludes",
    title: msg("Pull request exclude words"),
    description: msg(
      "A pull request whose title, author or source branch contains one of these is left out. One per line.",
    ),
    example: "renovate",
    rows: 3,
  },
  {
    field: "ticketPrefix",
    title: msg("Ticket prefix"),
    description: msg`Ticket keys start with it, such as ${{ example: "HELP" }}. Leave it empty to leave tickets out.`,
    example: "HELP",
  },
  {
    field: "ticketUrlTemplate",
    title: msg("Ticket address"),
    description: msg`The address of a ticket, with ${{ key: "{key}" }} where its key goes.`,
    example: "https://example.atlassian.net/browse/{key}",
  },
];

function CatchUpFieldRow({ copy, scopeKey }: { copy: FieldCopy; scopeKey: string }) {
  const { field } = copy;
  const gt = useGT();
  const m = useMessages();
  const { targets } = useSettingsScope();
  const settings = useScopedSettings((scoped) => scoped.catchUp);
  const updateSettings = useUpdateScopedSettings();
  const errorId = useId();
  const edited = useRef(false);
  const [refused, setRefused] = useState<{ inputKey: string; error: string | Msg } | null>(null);
  const saved = formatCatchUpField(field, settings);
  // Compared by field: the whole setting also holds what the server records about past runs.
  const mixed = targets.some(
    (target) => formatCatchUpField(field, target.settings.catchUp) !== saved,
  );
  // Saving a value shows it as saved: an address loses its trailing slash, a list its blank lines.
  const inputKey = `${scopeKey}:${mixed}:${saved}`;
  // What is wrong with the text in this input; a new input starts from a saved value.
  const error = refused?.inputKey === inputKey ? refused.error : null;
  const title = m(copy.title);
  const commit = (text: string) => {
    if (!edited.current) return;
    edited.current = false;
    const result = parseCatchUpField(field, text);
    if (!result.ok) {
      setRefused({ inputKey, error: result.error });
      return;
    }
    setRefused(null);
    if (mixed || formatCatchUpField(field, { ...settings, ...result.patch }) !== saved) {
      updateSettings({ catchUp: result.patch });
    }
  };
  const inputProps = {
    "aria-label": title,
    "aria-invalid": error !== null || undefined,
    "aria-describedby": error === null ? undefined : errorId,
    autoCapitalize: "none",
    spellCheck: false,
    placeholder: mixed ? gt({ context: "values differ across targets" })`Mixed` : copy.example,
    defaultValue: mixed ? "" : saved,
    onChange: () => {
      edited.current = true;
    },
  };
  const problem =
    error === null ? null : (
      <p id={errorId} role="alert" className="text-xs text-destructive">
        {m(error)}
      </p>
    );
  return (
    <SettingsRow
      serverScoped
      settingKeys={CATCH_UP_KEYS}
      settingField={field}
      mixed={mixed}
      title={title}
      description={m(copy.description)}
      status={copy.rows === undefined ? problem : undefined}
      control={
        copy.rows === undefined ? (
          <Input
            key={inputKey}
            {...inputProps}
            className="sm:w-72"
            onBlur={(event) => commit(event.target.value)}
          />
        ) : undefined
      }
    >
      {copy.rows === undefined ? null : (
        <div className="mt-3 flex max-w-2xl flex-col gap-1.5 pb-3.5">
          <Textarea
            key={inputKey}
            {...inputProps}
            rows={copy.rows}
            onBlur={(event) => commit(event.target.value)}
          />
          {problem}
        </div>
      )}
    </SettingsRow>
  );
}

export function CatchUpSettingsSection() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const { scope, environment, targets } = useSettingsScope();
  const enabled = useScopedSettings((scoped) => scoped.catchUp.enabled);
  const verbosity = useScopedSettings((scoped) => scoped.catchUp.verbosity);
  const updateSettings = useUpdateScopedSettings();
  // A catch-up is read with the environment's credentials; a project has nothing to override.
  if (scope.kind === "project" || scope.kind === "checkout") return null;
  if (environment?.serverConfig?.environment.capabilities.catchUp !== true) return null;
  const scopeKey = targets.map((target) => `${target.environmentId}:${target.projectId}`).join(",");
  const enabledMixed = targets.some((target) => target.settings.catchUp.enabled !== enabled);
  const verbosityMixed = targets.some((target) => target.settings.catchUp.verbosity !== verbosity);
  const pageTitle = gt`Catch-up page`;
  const verbosityTitle = gt`Report verbosity`;
  return (
    <SettingsSection
      {...searchableSetting("catch-up")}
      description={gt`What a catch-up reads and how it reports. The server reads Slack and Bitbucket with this machine's credentials, and everyone who can view this environment sees the catch-ups.`}
    >
      <SettingsRow
        serverScoped
        settingKeys={CATCH_UP_KEYS}
        settingField="enabled"
        mixed={enabledMixed}
        title={pageTitle}
        description={gt`Show the Catch up page, where an agent writes a rundown of a time window.`}
        control={
          <Switch
            mixed={enabledMixed}
            checked={enabledMixed ? false : enabled}
            onCheckedChange={(checked) =>
              updateSettings({ catchUp: { enabled: Boolean(checked) } })
            }
            aria-label={pageTitle}
          />
        }
      />
      <SettingsRow
        serverScoped
        settingKeys={CATCH_UP_KEYS}
        settingField="verbosity"
        mixed={verbosityMixed}
        title={verbosityTitle}
        description={gt`Brief gives each item one short line and skips repeats in channel summaries. Standard uses the original format. Detailed adds context on decisions and blockers.`}
        control={
          <Select<CatchUpVerbosity>
            value={verbosityMixed ? null : verbosity}
            onValueChange={(value) => {
              if (value !== null) updateSettings({ catchUp: { verbosity: value } });
            }}
          >
            <SelectTrigger size="sm" aria-label={verbosityTitle}>
              <SelectValue>
                {verbosityMixed
                  ? gt({ context: "values differ across targets" })`Mixed`
                  : m(VERBOSITY_LABELS[verbosity])}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {CatchUpVerbosity.literals.map((value) => (
                <SelectItem key={value} value={value}>
                  {m(VERBOSITY_LABELS[value])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      {FIELDS.map((copy) => (
        <CatchUpFieldRow key={copy.field} copy={copy} scopeKey={scopeKey} />
      ))}
    </SettingsSection>
  );
}
