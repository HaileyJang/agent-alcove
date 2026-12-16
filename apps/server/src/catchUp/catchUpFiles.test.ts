import { assert, describe, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";

import type { CollectedChannel } from "./catchUpCollect.ts";
import { buildCatchUpMaterial, catchUpReportText, isCatchUpReport } from "./catchUpFiles.ts";

const FROM = 1_796_850_000;
const window = { from: FROM, to: FROM + 86_400 };
const settings = {
  ...DEFAULT_SERVER_SETTINGS.catchUp,
  slackWorkspaceUrl: "https://acme.slack.com",
};
const NO_PULL_REQUESTS = {
  merged: [],
  raised: [],
  referenced: [],
  unresolved: [],
  excluded: [],
  gaps: [],
};

/** `count` one-message threads in each of two channels, every message `chars` long. */
const channels = (count: number, chars: number): ReadonlyArray<CollectedChannel> =>
  ["C0000000001", "C0000000002"].map((id, channelIndex) => ({
    channel: { id, name: `channel-${channelIndex}`, note: "" },
    gaps: [],
    unreadable: null,
    threads: Array.from({ length: count }, (_, index) => {
      const ts = `${FROM + index}.00000${channelIndex}`;
      return {
        parentTs: ts,
        messages: [
          {
            ts,
            author: "Dana Reyes",
            authorId: "U0AUTHOR01",
            text: "x".repeat(chars),
            replyCount: 0,
            inWindow: true,
          },
        ],
      };
    }),
  }));
const slackFiles = (material: ReturnType<typeof buildCatchUpMaterial>) =>
  material.files.filter((file) => file.path.startsWith("slack/"));
const threadsIn = (content: string) => content.split("\n## S").length - 1;

describe("isCatchUpReport", () => {
  const sections = ["Needs you", "#team", "Pull requests merged"];
  const report = (...headings: ReadonlyArray<string>) =>
    headings.map((heading) => `${heading}\n\ntext`).join("\n\n");

  it("takes a reply that opens with what needs the reader and has every section", () => {
    assert.isTrue(
      isCatchUpReport(
        report(
          "## Needs you (3)",
          "## #team (0)",
          "## Pull requests merged (12)",
          "## Not covered",
        ),
        sections,
      ),
    );
    // How a heading is dressed does not matter: bold, capitals, no count.
    assert.isTrue(
      isCatchUpReport(
        report("## **Needs You**", "## `#team` ( 4 )", "## Pull Requests Merged"),
        sections,
      ),
    );
  });

  it("does not take an apology, a part of a report, or one that opens with something else", () => {
    for (const reply of [
      "",
      "I could not read the files.",
      report("## Unable to write the report"),
      report("## Needs you (0)", "## Pull requests merged (0)"),
      report("## Summary", "## Needs you (0)", "## #team (0)", "## Pull requests merged (0)"),
      // A lower heading or a quoted one is not a section.
      report("### Needs you (0)", "## #team (0)", "## Pull requests merged (0)"),
    ]) {
      assert.isFalse(isCatchUpReport(reply, sections), reply);
    }
  });
});

describe("a report the page cannot show as one", () => {
  const sections = ["Needs you", "#team", "Pull requests merged"];
  const good = [
    "## Needs you (1)",
    "- [Dana](#cite-S2)",
    "## #team (0)",
    "## Pull requests merged (0)",
  ].join("\n\n");

  it("reads a report out of the one code fence a model wrapped it in", () => {
    for (const fence of ["```", "```markdown", "~~~md", "````"]) {
      const reply = `${fence}\n${good}\n${fence.replace(/[a-z]+$/, "")}\n`;
      // As written, its headings are lines of code: no outline, no links.
      assert.isFalse(isCatchUpReport(reply, sections), fence);
      assert.equal(catchUpReportText(reply), good);
      assert.isTrue(isCatchUpReport(catchUpReportText(reply), sections), fence);
    }
    // A reply with anything beside the fence is left as it is.
    const withWords = `Here it is:\n\n\`\`\`\n${good}\n\`\`\``;
    assert.equal(catchUpReportText(withWords), withWords);
    assert.isFalse(isCatchUpReport(catchUpReportText(withWords), sections));
    assert.equal(catchUpReportText(good), good);
  });

  it("does not count a heading the page would not draw as a section", () => {
    const hidden = (section: string) => good.replace("## #team (0)", section);
    for (const reply of [
      // Inside a code block, a quote, a list item, an HTML comment or block, or as raw HTML.
      hidden("```\n## #team (0)\n```"),
      hidden("> ## #team (0)"),
      hidden("- item\n\n  ## #team (0)"),
      hidden("<!--\n\n## #team (0)\n\n-->"),
      hidden("<div>\n## #team (0)\n</div>"),
      hidden("<h2>#team (0)</h2>"),
      hidden("    ## #team (0)"),
    ]) {
      assert.isFalse(isCatchUpReport(reply, sections), reply);
    }
    assert.isTrue(isCatchUpReport(good, sections));
  });
});

describe("buildCatchUpMaterial", () => {
  it("shortens long messages before it leaves any thread out, and says how many", () => {
    // 2 x 100 x 3,000 characters is over the budget; at 1,500 each it fits.
    const material = buildCatchUpMaterial({
      settings,
      window,
      channels: channels(100, 3_000),
      pullRequests: NO_PULL_REQUESTS,
    });
    assert.deepEqual(
      [material.coverage.gaps, material.coverage.complete, material.coverage.notes],
      [
        [],
        true,
        [
          "200 messages written in the window are longer than 1500 characters and are cut there. Every message is covered; the rest of a cut one is behind its thread's link.",
        ],
      ],
    );
    assert.deepEqual(
      slackFiles(material).map((file) => [file.path, threadsIn(file.content)]),
      [
        ["slack/channel-0-c0000000001.md", 100],
        ["slack/channel-1-c0000000002.md", 100],
      ],
    );
    assert.include(slackFiles(material)[0]?.content ?? "", `${"x".repeat(1_500)} [cut]`);
    const brief = material.files.find((file) => file.path === "catch-up.md")?.content ?? "";
    assert.include(brief, "a message longer than 1500 characters is shortened");
    assert.lengthOf(Object.keys(material.citations), 200);

    // A window that fits is whole, and says nothing about shortening.
    const whole = buildCatchUpMaterial({
      settings,
      window,
      channels: channels(10, 3_000),
      pullRequests: NO_PULL_REQUESTS,
    });
    assert.deepEqual([whole.coverage.notes, whole.coverage.complete], [[], true]);
    assert.notInclude(slackFiles(whole)[0]?.content ?? "", "[cut]");
  });

  it("gives each channel an equal share when even the shortest form is too long", () => {
    const material = buildCatchUpMaterial({
      settings,
      window,
      channels: channels(700, 400),
      pullRequests: NO_PULL_REQUESTS,
    });
    const kept = slackFiles(material).map((file) => threadsIn(file.content));
    assert.isTrue(kept.every((count) => count > 0 && count < 700));
    assert.isTrue(Math.abs(kept[0]! - kept[1]!) <= 5);
    assert.isTrue(slackFiles(material).every((file) => file.content.length <= 201_000));
    assert.deepEqual(material.coverage.gaps, [
      `#channel-0: ${700 - kept[0]!} threads did not fit and were left out.`,
      `#channel-1: ${700 - kept[1]!} threads did not fit and were left out.`,
    ]);
    assert.isFalse(material.coverage.complete);
    // A thread that was left out keeps its id, so ids never shift between levels.
    assert.lengthOf(Object.keys(material.citations), 1_400);
  });

  it("names a ticket only when a staged message names it, with the thread to read", () => {
    const message = (index: number, text: string, inWindow: boolean) => ({
      ts: `${FROM - 1000 + index}.000000`,
      author: "Dana Reyes",
      authorId: "U0AUTHOR01",
      text,
      replyCount: 0,
      inWindow,
    });
    const material = buildCatchUpMaterial({
      settings: {
        ...settings,
        repos: ["acme/widgets"],
        ticketPrefix: "HELP",
        ticketUrlTemplate: "https://tickets.example/browse/{key}",
      },
      window,
      channels: [
        {
          channel: { id: "C0000000001", name: "team", note: "" },
          gaps: [],
          unreadable: null,
          threads: [
            {
              parentTs: `${FROM - 1000}.000000`,
              messages: [
                message(0, "HELP-7 is open", false),
                // Too far before the new reply to be shown, so the agent could say nothing of it.
                message(1, "see also HELP-99", false),
                message(2, "ok", false),
                message(3, "ok", false),
                message(4, "ok", false),
                message(1001, "HELP-7 is fixed, HELP-8 is next", true),
              ],
            },
          ],
        },
      ],
      pullRequests: {
        ...NO_PULL_REQUESTS,
        merged: [
          {
            workspace: "acme",
            repo: "widgets",
            number: 70,
            title: "HELP-8: retry the probe",
            author: "Ana Lima",
            state: "MERGED",
            at: "2026-12-10T01:00:00.000Z",
            sourceBranch: "fix/probe",
            description: "",
            approvers: [],
            youReview: false,
          },
        ],
      },
    });
    const brief = material.files.find((file) => file.path === "catch-up.md")?.content ?? "";
    // The run names the headings its report must have: tickets only when one is named.
    assert.deepEqual(material.sections, [
      "Needs you",
      "Tickets",
      "#team",
      "Pull requests merged",
      "Pull requests raised",
    ]);
    assert.include(
      brief,
      "`Needs you`, `Tickets`, `#team`, `Pull requests merged`, `Pull requests raised`",
    );
    assert.include(brief, "## Tickets named (2)");
    assert.include(brief, "- T1 = HELP-7, named in S1");
    assert.include(brief, "- T2 = HELP-8, named in S1, P1");
    assert.notInclude(brief, "HELP-99");
    assert.deepEqual(
      [material.citations.T1, material.citations.T2, material.citations.T3],
      ["https://tickets.example/browse/HELP-7", "https://tickets.example/browse/HELP-8", undefined],
    );
  });

  it("writes one file for each channel, whatever the channels are called", () => {
    const [first, second] = channels(1, 10);
    const material = buildCatchUpMaterial({
      settings,
      window,
      channels: [
        // A name that is another channel's id, a name with nothing usable in it, and a repeat.
        { ...first!, channel: { id: "C0000000001", name: "c0000000002", note: "" } },
        { ...second!, channel: { id: "C0000000002", name: "!!!", note: "" } },
        { ...second!, channel: { id: "C0000000003", name: "c0000000002", note: "" } },
      ],
      pullRequests: NO_PULL_REQUESTS,
    });
    assert.deepEqual(
      slackFiles(material).map((file) => file.path),
      [
        "slack/c0000000002-c0000000001.md",
        "slack/c0000000002.md",
        "slack/c0000000002-c0000000003.md",
      ],
    );
  });
});
