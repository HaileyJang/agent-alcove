import {
  CATCH_UP_DEFAULT_TIME_ZONE,
  type CatchUpSettings,
  CatchUpSettingsPatch,
  CatchUpSlackChannel,
  catchUpSlackOrigin,
  catchUpTicketUrl,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-react";

export type CatchUpTextField = Exclude<keyof CatchUpSettingsPatch, "enabled" | "verbosity">;

export type CatchUpFieldResult =
  | { readonly ok: true; readonly patch: CatchUpSettingsPatch }
  | { readonly ok: false; readonly error: string | Msg };

const isPatch = Schema.is(CatchUpSettingsPatch);
const isChannel = Schema.is(CatchUpSlackChannel);

const invalid = (error: string | Msg): CatchUpFieldResult => ({ ok: false, error });

// The lines that hold something, trimmed, with their place in the field counted from 1.
const filledLines = (text: string) =>
  text
    .split("\n")
    .map((line, index) => ({ line: index + 1, value: line.trim() }))
    .filter(({ value }) => value !== "");

const CHANNEL_LINE = /^(\S+)\s+([^|]*?)\s*(?:\|\s*(.*))?$/;

function parseChannels(text: string): CatchUpFieldResult {
  const channels: Array<CatchUpSlackChannel> = [];
  for (const { line, value } of filledLines(text)) {
    const [, id = "", name = "", note = ""] = CHANNEL_LINE.exec(value) ?? [];
    const channel = { id, name: name.replace(/^#/, ""), note };
    if (channel.name === "" || !isChannel(channel)) {
      return invalid(
        msg`Line ${{ line }}: write the channel's ID, its name, and an optional note after ${{ bar: '"|"' }}, for example ${{ example: "C0123456789 team | decisions only" }}.`,
      );
    }
    // The server refuses to run with a channel listed twice; say so where it is fixed.
    if (channels.some((listed) => listed.id === channel.id)) {
      return invalid(msg`Line ${{ line }}: this channel is already listed.`);
    }
    channels.push(channel);
  }
  return { ok: true, patch: { slackChannels: channels } };
}

type LineField = "aliases" | "slackIgnoredAuthors" | "repos" | "pullRequestExcludes";

function parseLines(field: LineField, text: string): CatchUpFieldResult {
  const lines = filledLines(text);
  const bad = lines.find(({ value }) => !isPatch({ [field]: [value] }));
  if (bad !== undefined) {
    return invalid(
      field === "repos"
        ? msg`Line ${{ line: bad.line }}: write the repository as ${{ form: "workspace/repo" }}.`
        : msg`Line ${{ line: bad.line }} is too long.`,
    );
  }
  return { ok: true, patch: { [field]: lines.map(({ value }) => value) } };
}

/**
 * What a field's text saves, or what is wrong with it. Lists hold one entry per line; blank
 * lines are left out.
 */
export function parseCatchUpField(field: CatchUpTextField, text: string): CatchUpFieldResult {
  const value = text.trim();
  switch (field) {
    case "slackChannels":
      return parseChannels(text);
    case "aliases":
    case "slackIgnoredAuthors":
    case "repos":
    case "pullRequestExcludes":
      return parseLines(field, text);
    case "timeZone":
      if (value === "") return { ok: true, patch: { timeZone: CATCH_UP_DEFAULT_TIME_ZONE } };
      return Option.isSome(DateTime.zoneMakeNamed(value))
        ? { ok: true, patch: { timeZone: value } }
        : invalid(
            msg`Enter a time zone by its IANA name, such as ${{ example: CATCH_UP_DEFAULT_TIME_ZONE }}.`,
          );
    case "slackWorkspaceUrl": {
      const origin = value === "" ? "" : catchUpSlackOrigin(value);
      return origin === null
        ? invalid(
            msg`Enter the workspace's address and nothing after it, such as ${{ example: "https://example.slack.com" }}.`,
          )
        : { ok: true, patch: { slackWorkspaceUrl: origin } };
    }
    case "slackUserId":
      return value === "" || /^[A-Z0-9]+$/.test(value)
        ? { ok: true, patch: { slackUserId: value } }
        : invalid(
            msg`Enter the member ID from your Slack profile, such as ${{ example: "U012AB3CD" }}.`,
          );
    case "ticketPrefix":
      return value === "" || /^[A-Z][A-Z0-9]{0,19}$/.test(value)
        ? { ok: true, patch: { ticketPrefix: value } }
        : invalid(
            msg`Enter the letters ticket keys start with, in capitals, such as ${{ example: "HELP" }}.`,
          );
    case "ticketUrlTemplate":
      return value === "" || catchUpTicketUrl(value, "KEY-1") !== null
        ? { ok: true, patch: { ticketUrlTemplate: value } }
        : invalid(
            msg`Enter an https address with ${{ key: "{key}" }} in its path, such as ${{ example: "https://example.atlassian.net/browse/{key}" }}.`,
          );
  }
}

/** A field's saved value as the text its input shows; `parseCatchUpField` reads it back. */
export function formatCatchUpField(field: CatchUpTextField, settings: CatchUpSettings): string {
  if (field === "slackChannels") {
    return settings.slackChannels
      .map(({ id, name, note }) => (note === "" ? `${id} ${name}` : `${id} ${name} | ${note}`))
      .join("\n");
  }
  const value = settings[field];
  return typeof value === "string" ? value : value.join("\n");
}
