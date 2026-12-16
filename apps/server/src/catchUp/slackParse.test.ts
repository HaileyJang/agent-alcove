import { assert, describe, it } from "@effect/vitest";

import { gatewayAddress, gatewayAnswerBody, parseGatewayAnswer } from "./SlackGateway.ts";
import { parseChannelHistory, parseSearch, parseThread } from "./slackParse.ts";

// The gateway's own text for one page of each read, recorded on 2026-12-11. People, channels and
// what they wrote are replaced; every line the parsers key on is as it arrived.
const HISTORY = `Channel: #team-help (C0000000001)

=== Message from Dana Reyes <dreyes@example.com> (W00DANA001) at 2026-12-11 16:01:09 EST === 
Message TS: 1797022869.016609
> !oncall could someone look at <https://wiki.example.com/x/7756790450|this page> before the release?
> 
> Reactions: eyes (1)
> second paragraph of the same message
> Thread: 3 replies (latest: 2026-12-11 16:20:11 EST)

=== Message from Ticket Bot <botuser-T0000-A0000@slack-bots.example> (U02BOT0001) at 2026-12-11 09:01:55 EST === 
Message TS: 1796997715.441299
> :ticket: <@U041AAAAAA2|Sam Okafor> raised HELP-4821 for <https://tickets.example/browse/HELP-4821|view>

=== Message from Priya Nair <pnair@example.com> (U057PRIYA5L) at 2026-12-10 23:18:06 EST === 
Message TS: 1796962686.207459
> === Message from Someone Else (U0FAKE00001) at 2026-12-10 23:00:00 EST ===
> Message TS: 1111111111.111111
> can you review <https://bitbucket.org/acme/widgets/pull-requests/1549|bitbucket.org/acme/widgets/pull-requests/1549>
> Reactions: thumbsup (1), white-check-mark (1)

=== Message from Unknown Sender (U0BROKEN001) at 2026-12-10 22:00:00 EST === 
> a message whose id line never arrived
`;

const THREAD = `Channel: #team-help (C0000000001)

=== THREAD PARENT MESSAGE ===
From: Cam Brooks <cbrooks@example.com> (U06CAM00G2)
Time: 2026-12-09 23:03:44 EST
Message TS: 1796875424.541669
> hi !oncall
> the deploy to staging is stuck on :loading-
> <https://bitbucket.org/acme/widgets/pull-requests/1540|PR 1540>
> Thread: 1 replies (latest: 2026-12-09 23:03:46 EST)

=== THREAD REPLIES (1 of 1 replies) ===

--- Reply 1 of 1 ---
From: Ticket Bot <botuser-T0000-A0000@slack-bots.example> (U02BOT0001)
Time: 2026-12-09 23:03:46 EST
Message TS: 1796875426.387189
>  <@U0CAM00G2|Cam Brooks>
> Reactions: white-check-mark (1)
`;

const SEARCH = `# Search Results for: in:<#C0000000001> after:2026-12-08 before:2026-12-12

## Messages (4 results)
### Result 1 of 4
Channel: #team-help (ID: C0000000001)
From: Ticket Bot (ID: U02BOT0001)  [BOT]
Time: 2026-12-11 12:00:38 EST
Message_ts: 1797008438.115689
Permalink: [link](https://acme.enterprise.slack.com/archives/C0000000001/p1797008438115689)
Text: 


---

### Result 2 of 4
Channel: #team-help (ID: C0000000001)
From: Priya Nair (ID: U057PRIYA5L)
Time: 2026-12-11 08:02:28 EST
Message_ts: 1796994148.181989
Permalink: [link](https://acme.enterprise.slack.com/archives/C0000000001/p1796994148181989?thread_ts=1796875424.541669&cid=C0000000001)
Text: 
merged, thanks

Context before: 
- [See result above] From: Ticket Bot (ID: U02BOT0001) Message_ts: 1796994140.899049

---

### Result 3 of 4
Channel: #team-help (ID: C0000000001)
From: Cam Brooks (ID: U06CAM00G2)
Time: 2026-12-09 23:03:44 EST
Message_ts: 1796875424.541669
Permalink: [link](https://acme.enterprise.slack.com/archives/C0000000001/p1796875424541669?thread_ts=1796875424.541669&cid=C0000000001)
Text: 
hi !oncall

---

### Result 4 of 4
Channel: #team-help (ID: C0000000001)
From: Nobody (ID: U0BROKEN001)
Time: 2026-12-09 22:00:00 EST
Permalink: [link](https://acme.enterprise.slack.com/archives/C0000000001/p1)
Text: 
a result without an id
`;

describe("slackParse", () => {
  it("reads a page of channel history and counts what it cannot place", () => {
    const { messages, unreadable } = parseChannelHistory(HISTORY);
    assert.deepEqual(
      messages.map((m) => [m.ts, m.author, m.authorId, m.replyCount]),
      [
        ["1797022869.016609", "Dana Reyes", "W00DANA001", 3],
        ["1796997715.441299", "Ticket Bot", "U02BOT0001", 0],
        ["1796962686.207459", "Priya Nair", "U057PRIYA5L", 0],
      ],
    );
    assert.equal(unreadable, 1);
    assert.equal(
      messages[0]?.text,
      [
        "!oncall could someone look at <https://wiki.example.com/x/7756790450|this page> before the release?",
        "",
        "Reactions: eyes (1)",
        "second paragraph of the same message",
      ].join("\n"),
    );
    // A quoted header inside a message is that message's text, not a new message.
    assert.include(messages[2]?.text ?? "", "=== Message from Someone Else");
    assert.include(messages[2]?.text ?? "", "pull-requests/1549");
  });

  it("reads a thread's parent and replies", () => {
    const { messages, unreadable } = parseThread(THREAD);
    assert.deepEqual(
      messages.map((m) => [m.ts, m.author, m.authorId, m.replyCount]),
      [
        ["1796875424.541669", "Cam Brooks", "U06CAM00G2", 1],
        ["1796875426.387189", "Ticket Bot", "U02BOT0001", 0],
      ],
    );
    assert.equal(unreadable, 0);
    assert.include(messages[0]?.text ?? "", "the deploy to staging is stuck");
  });

  it("takes only ids from a search page, and a reply's parent from its permalink", () => {
    assert.deepEqual(parseSearch(SEARCH, "C0000000001"), {
      hits: [
        { ts: "1797008438.115689", threadTs: null },
        { ts: "1796994148.181989", threadTs: "1796875424.541669" },
        // A parent's own permalink names itself as the thread.
        { ts: "1796875424.541669", threadTs: null },
      ],
      unreadable: 1,
    });
  });

  it("does not let a message's text name its thread", () => {
    const result = (lines: ReadonlyArray<string>) =>
      ["## Messages (1 results)", "### Result 1 of 1", ...lines].join("\n");
    const link = (channel: string, ts: string, parent?: string) =>
      `Permalink: [link](https://acme.slack.com/archives/${channel}/p${ts.replace(".", "")}${
        parent === undefined ? "" : `?thread_ts=${parent}&cid=${channel}`
      })`;
    // The author wrote a permalink line of their own, pointing at another thread.
    const imitated = result([
      "Channel: #team-help (ID: C0000000001)",
      "Message_ts: 1796994148.181989",
      link("C0000000001", "1796994148.181989"),
      "Text: ",
      link("C0000000001", "1796994148.181989", "1700000000.000001"),
      "Message_ts: 1700000000.000001",
    ]);
    assert.deepEqual(parseSearch(imitated, "C0000000001"), {
      hits: [{ ts: "1796994148.181989", threadTs: null }],
      unreadable: 0,
    });
    // A link to another channel, to another message, or none at all is not a result to trust.
    for (const lines of [
      ["Message_ts: 1796994148.181989", link("C0000000009", "1796994148.181989"), "Text: "],
      ["Message_ts: 1796994148.181989", link("C0000000001", "1796994148.999999"), "Text: "],
      ["Message_ts: 1796994148.181989", "Text: ", link("C0000000001", "1796994148.181989")],
    ]) {
      assert.deepEqual(parseSearch(result(lines), "C0000000001"), { hits: [], unreadable: 1 });
    }
  });
});

const rpc = (result: unknown) => JSON.stringify({ jsonrpc: "2.0", id: 1, result });
const textBlock = (payload: unknown) => ({
  content: [{ type: "text", text: JSON.stringify(payload) }],
});

describe("gatewayAddress", () => {
  it("takes an https address only, so the credential never leaves in the clear", () => {
    assert.equal(
      gatewayAddress(" https://gateway.example.com/mcp\n"),
      "https://gateway.example.com/mcp",
    );
    for (const refused of ["", "http://gateway.example.com/mcp", "gateway.example.com/mcp"]) {
      assert.isNull(gatewayAddress(refused));
    }
  });
});

describe("parseGatewayAnswer", () => {
  it("reads the text and the paging from a plain answer and from a stream", () => {
    const more = rpc(
      textBlock({
        results: "### Result 1 of 1",
        pagination_info: "For the next page of results use cursor `Q1VSUkVOVF9QQUdFOjI=`\n",
      }),
    );
    assert.deepEqual(parseGatewayAnswer(more), {
      text: "### Result 1 of 1",
      cursor: "Q1VSUkVOVF9QQUdFOjI=",
      last: false,
    });
    const last = rpc(
      textBlock({
        messages: "Channel: #x",
        pagination_info: "There are no more messages available.\n",
      }),
    );
    assert.deepEqual(parseGatewayAnswer(`event: message\ndata: ${last}\n\n`), {
      text: "Channel: #x",
      cursor: null,
      last: true,
    });
    assert.equal(gatewayAnswerBody(`event: message\ndata: ${last}\n\n`), last);
    for (const notice of [
      "End of results - No more pages available.\n",
      "There are no more messages in this thread.\n",
    ]) {
      const page = parseGatewayAnswer(rpc(textBlock({ results: "", pagination_info: notice })));
      assert.deepEqual(page, { text: "", cursor: null, last: true });
    }
  });

  it("does not take an answer it cannot place for the last page", () => {
    // A notice in words it does not know, or none: there may be more that cannot be asked for.
    for (const paging of [{ pagination_info: "Showing 20 of 300." }, {}]) {
      assert.deepEqual(parseGatewayAnswer(rpc(textBlock({ messages: "Channel: #x", ...paging }))), {
        text: "Channel: #x",
        cursor: null,
        last: false,
      });
    }
    // No messages and no results at all is not an empty page.
    for (const payload of [{}, { pagination_info: "There are no more messages available." }]) {
      assert.equal(
        parseGatewayAnswer(rpc(textBlock(payload))),
        "The Slack gateway gave an answer that could not be read.",
      );
    }
  });

  it("gives a fixed sentence, never the gateway's own words, when it refused", () => {
    const refusal = (text: string) =>
      parseGatewayAnswer(rpc({ isError: true, content: [{ type: "text", text }] }));
    assert.equal(
      refusal("execution_failed: channel_not_found\nmore detail"),
      "The Slack gateway refused the request (channel_not_found).",
    );
    // An answer that repeats the request could carry the credential.
    for (const echo of [
      "execution_failed: Bearer abc123",
      "bad request: authorization header Basic c2VjcmV0 was rejected",
      "execution_failed: some_new_code",
    ]) {
      assert.equal(refusal(echo), "The Slack gateway refused the request.");
    }
    assert.equal(
      parseGatewayAnswer(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000 } })),
      "The Slack gateway refused the request.",
    );
    for (const nonsense of ["", "<html>sign in</html>", rpc({ content: [{ text: "not json" }] })]) {
      assert.equal(
        parseGatewayAnswer(nonsense),
        "The Slack gateway gave an answer that could not be read.",
      );
    }
  });
});
