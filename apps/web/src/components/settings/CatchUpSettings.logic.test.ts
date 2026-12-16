import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { m } from "~/i18n/messages";

import {
  type CatchUpTextField,
  formatCatchUpField,
  parseCatchUpField,
} from "./CatchUpSettings.logic";

const saved = (field: CatchUpTextField, text: string) => {
  const result = parseCatchUpField(field, text);
  return result.ok ? result.patch : null;
};

const problem = (field: CatchUpTextField, text: string) => {
  const result = parseCatchUpField(field, text);
  return result.ok ? null : m(result.error);
};

describe("parseCatchUpField", () => {
  it("reads one Slack channel per line: its ID, its name, and an optional note", () => {
    const text = [
      "C0123456789 team | only decisions and asks",
      "",
      "  C0ABCDEFGHIJ   #help-shared  ",
      "G012345678 dev|",
    ].join("\n");
    expect(saved("slackChannels", text)).toEqual({
      slackChannels: [
        { id: "C0123456789", name: "team", note: "only decisions and asks" },
        { id: "C0ABCDEFGHIJ", name: "help-shared", note: "" },
        { id: "G012345678", name: "dev", note: "" },
      ],
    });
    expect(saved("slackChannels", " \n")).toEqual({ slackChannels: [] });
  });

  it.each([
    ["an ID with no name", "C0123456789 team\nC0123456789"],
    ["a name with no ID", "C0123456789 team\n#help"],
    ["an ID that is not a channel ID", "C0123456789 team\nc0123456789 help"],
    ["a note with no name", "C0123456789 team\nC0123456780 | note"],
    ["a name that is too long", `C0123456789 team\nC0123456780 ${"n".repeat(81)}`],
  ])("names the line of %s", (_, text) => {
    expect(problem("slackChannels", text)).toMatch(/^Line 2: write the channel's ID/);
    expect(problem("slackChannels", "C0123456789 team\n\nC0123456789 again | note")).toBe(
      "Line 3: this channel is already listed.",
    );
  });

  it("reads repositories as workspace/repo and names the line that is not one", () => {
    expect(saved("repos", "acme/widgets\n\n acme/platform.tools \n")).toEqual({
      repos: ["acme/widgets", "acme/platform.tools"],
    });
    expect(problem("repos", "acme/widgets\n\nhttps://bitbucket.org/acme/widgets")).toBe(
      "Line 3: write the repository as workspace/repo.",
    );
    expect(problem("repos", "widgets")).toBe("Line 1: write the repository as workspace/repo.");
  });

  it("reads the other lists a line at a time and refuses a line the server would", () => {
    expect(saved("aliases", "!oncall\n @platform-team \n")).toEqual({
      aliases: ["!oncall", "@platform-team"],
    });
    expect(saved("slackIgnoredAuthors", "Deploy Bot")).toEqual({
      slackIgnoredAuthors: ["Deploy Bot"],
    });
    expect(problem("pullRequestExcludes", `renovate\n${"x".repeat(301)}`)).toBe(
      "Line 2 is too long.",
    );
  });

  it("saves the workspace's origin and refuses an address with anything more", () => {
    expect(saved("slackWorkspaceUrl", " https://acme.slack.com/ ")).toEqual({
      slackWorkspaceUrl: "https://acme.slack.com",
    });
    expect(saved("slackWorkspaceUrl", "")).toEqual({ slackWorkspaceUrl: "" });
    for (const address of [
      "acme.slack.com",
      "http://acme.slack.com",
      "https://acme.slack.com/archives/C0123456789",
      "https://user@acme.slack.com",
    ]) {
      expect(problem("slackWorkspaceUrl", address)).toMatch(/^Enter the workspace's address/);
    }
  });

  it("checks the time zone, the member ID and the ticket settings", () => {
    expect(saved("timeZone", " Europe/Berlin ")).toEqual({ timeZone: "Europe/Berlin" });
    expect(saved("timeZone", "")).toEqual({ timeZone: "America/New_York" });
    expect(problem("timeZone", "Eastern")).toMatch(/IANA name/);
    expect(saved("slackUserId", "U012AB3CD")).toEqual({ slackUserId: "U012AB3CD" });
    expect(problem("slackUserId", "@kim")).toMatch(/member ID/);
    expect(saved("ticketPrefix", "OPS2HELP")).toEqual({ ticketPrefix: "OPS2HELP" });
    expect(problem("ticketPrefix", "help-")).toMatch(/in capitals/);
    const template = "https://acme.atlassian.net/browse/{key}";
    expect(saved("ticketUrlTemplate", template)).toEqual({ ticketUrlTemplate: template });
    expect(problem("ticketUrlTemplate", "https://acme.atlassian.net/browse/")).toMatch(/\{key\}/);
    expect(problem("ticketUrlTemplate", "http://acme.example/{key}")).toMatch(/https address/);
  });
});

describe("formatCatchUpField", () => {
  it("shows saved values as the text that saves them again", () => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS.catchUp,
      slackChannels: [
        { id: "C0123456789", name: "team", note: "only decisions" },
        { id: "C0ABCDEFGHIJ", name: "help", note: "" },
      ],
      repos: ["acme/widgets", "acme/tools"],
    };
    const channels = formatCatchUpField("slackChannels", settings);
    expect(channels).toBe("C0123456789 team | only decisions\nC0ABCDEFGHIJ help");
    expect(saved("slackChannels", channels)).toEqual({ slackChannels: settings.slackChannels });
    expect(formatCatchUpField("repos", settings)).toBe("acme/widgets\nacme/tools");
    expect(formatCatchUpField("timeZone", settings)).toBe("America/New_York");
    expect(formatCatchUpField("aliases", settings)).toBe("");
  });
});
