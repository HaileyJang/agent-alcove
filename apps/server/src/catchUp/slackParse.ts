/**
 * Reads the text the Slack gateway writes. It is made for a reader, not for a parser, so every
 * function also counts what it could not read; the collector reports that as a coverage gap.
 */

export interface SlackMessage {
  /** Slack's id of the message: epoch seconds with six decimals. */
  readonly ts: string;
  readonly author: string;
  readonly authorId: string | null;
  readonly text: string;
  /** Replies under a top-level message, as its history line says; 0 for a reply. */
  readonly replyCount: number;
}

export interface ParsedMessages {
  readonly messages: ReadonlyArray<SlackMessage>;
  /** Message blocks that had no usable id. */
  readonly unreadable: number;
}

const TS = /^[0-9]{10}\.[0-9]{6}$/;
const HISTORY_HEADER = /^=== Message from (.*) \(([A-Z0-9]+)\) at .* ===\s*$/;
const THREAD_HEADER = /^(?:=== THREAD PARENT MESSAGE ===|--- Reply [0-9]+ of [0-9]+ ---)\s*$/;
const FROM_LINE = /^From: (.*) \(([A-Z0-9]+)\)\s*$/;
const TS_LINE = /^Message TS: (\S+)\s*$/;
const THREAD_NOTE = /^Thread: ([0-9]+) repl/;

export const isSlackTs = (value: string) => TS.test(value);
export const slackTsSeconds = (ts: string) => Number(ts);

const authorName = (raw: string) => raw.replace(/\s*<[^>]*>\s*$/, "").trim() || "unknown";

interface Draft {
  author: string;
  authorId: string | null;
  ts: string | null;
  lines: Array<string>;
  replyCount: number;
}

function finish(draft: Draft | null, out: Array<SlackMessage>): number {
  if (draft === null) return 0;
  if (draft.ts === null || !TS.test(draft.ts)) return 1;
  out.push({
    ts: draft.ts,
    author: draft.author,
    authorId: draft.authorId,
    text: draft.lines.join("\n").trim(),
    replyCount: draft.replyCount,
  });
  return 0;
}

function parseBlocks(text: string, isHeader: (line: string) => Draft | null): ParsedMessages {
  const messages: Array<SlackMessage> = [];
  let unreadable = 0;
  let draft: Draft | null = null;
  for (const line of text.split("\n")) {
    const started = isHeader(line);
    if (started !== null) {
      unreadable += finish(draft, messages);
      draft = started;
      continue;
    }
    if (draft === null) continue;
    const from = FROM_LINE.exec(line);
    if (from !== null && draft.ts === null) {
      draft.author = authorName(from[1] ?? "");
      draft.authorId = from[2] ?? null;
      continue;
    }
    const ts = TS_LINE.exec(line);
    if (ts !== null && draft.ts === null) {
      draft.ts = ts[1] ?? null;
      continue;
    }
    if (!line.startsWith(">")) continue;
    const body = line.replace(/^> ?/, "");
    const note = THREAD_NOTE.exec(body);
    if (note === null) draft.lines.push(body);
    else draft.replyCount = Number(note[1]);
  }
  unreadable += finish(draft, messages);
  return { messages, unreadable };
}

const blank = (author = "unknown", authorId: string | null = null): Draft => ({
  author,
  authorId,
  ts: null,
  lines: [],
  replyCount: 0,
});

/** The messages of one page of channel history. */
export function parseChannelHistory(text: string): ParsedMessages {
  return parseBlocks(text, (line) => {
    const header = HISTORY_HEADER.exec(line);
    return header === null ? null : blank(authorName(header[1] ?? ""), header[2] ?? null);
  });
}

/** The messages of one page of a thread, the parent first when the page has it. */
export function parseThread(text: string): ParsedMessages {
  return parseBlocks(text, (line) => (THREAD_HEADER.test(line) ? blank() : null));
}

export interface SlackSearchHit {
  readonly ts: string;
  /** The parent of a reply; null for a top-level message. */
  readonly threadTs: string | null;
}

const RESULT_SPLIT = /^### Result [0-9]+ of [0-9]+\s*$/m;
const HIT_TS = /^Message_ts: (\S+)\s*$/m;
const HIT_LINK =
  /^Permalink: \[link\]\(https:\/\/[^/\s)]+\/archives\/([A-Z0-9]+)\/p([0-9]{16})(?:\?thread_ts=([0-9]{10}\.[0-9]{6})&cid=([A-Z0-9]+))?\)\s*$/m;

/**
 * Which messages of `channelId` a search page found. Only ids are taken, and only from the lines
 * the gateway writes above a result's text: the text is the author's and can imitate them. A
 * result whose link does not name the same channel and message counts as unreadable.
 */
export function parseSearch(
  text: string,
  channelId: string,
): {
  readonly hits: ReadonlyArray<SlackSearchHit>;
  readonly unreadable: number;
} {
  const hits: Array<SlackSearchHit> = [];
  let unreadable = 0;
  for (const block of text.split(RESULT_SPLIT).slice(1)) {
    const [head = ""] = block.split(/^Text:/m);
    const ts = HIT_TS.exec(head)?.[1];
    const link = HIT_LINK.exec(head);
    if (
      ts === undefined ||
      !TS.test(ts) ||
      link === null ||
      link[1] !== channelId ||
      link[2] !== ts.replace(".", "") ||
      (link[4] !== undefined && link[4] !== channelId)
    ) {
      unreadable += 1;
      continue;
    }
    const threadTs = link[3] ?? null;
    hits.push({ ts, threadTs: threadTs === ts ? null : threadTs });
  }
  return { hits, unreadable };
}
