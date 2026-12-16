import { CATCH_UP_SLACK_CREDENTIAL_VARIABLE } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { readLoginShellVariables } from "../os-jank.ts";

// The gateway's address comes from the host, like the credential, and is the one address this
// service calls. The same gateway also offers tools that send and administer; only the three
// read tools named below are ever requested.
const GATEWAY_VARIABLE = "INTEGRATIONS_SERVICE_MCP_URL";
const AUTH_VARIABLE = CATCH_UP_SLACK_CREDENTIAL_VARIABLE;
const CLOUD_ID_VARIABLE = "CC_SLACK_CLOUD_ID";
const READ_CHANNEL = "slackmcp_slack_read_channel";
const READ_THREAD = "slackmcp_slack_read_thread";
const SEARCH = "slackmcp_slack_search_public_and_private";
const TIMEOUT = Duration.seconds(45);
const MAX_ANSWER_CHARS = 2_000_000;

export class SlackGatewayError extends Schema.TaggedError<SlackGatewayError>()(
  "SlackGatewayError",
  {
    kind: Schema.Literals(["not-set-up", "refused", "failed"]),
    message: Schema.String,
  },
) {}

/** One page of a gateway answer: the text written for a reader, and where the next page is. */
export interface SlackPage {
  readonly text: string;
  readonly cursor: string | null;
  /** The gateway said this is the last page. False with no cursor means it did not say. */
  readonly last: boolean;
}

/** Three reads of Slack and nothing else, on one credential held in memory. */
export interface SlackReader {
  readonly readChannel: (input: {
    readonly channelId: string;
    /** Epoch seconds. */
    readonly oldest: number;
    readonly latest: number;
    readonly cursor?: string | undefined;
  }) => Effect.Effect<SlackPage, SlackGatewayError>;
  readonly readThread: (input: {
    readonly channelId: string;
    readonly ts: string;
    readonly cursor?: string | undefined;
  }) => Effect.Effect<SlackPage, SlackGatewayError>;
  /** Messages of one channel between two days (`YYYY-MM-DD`, both exclusive), replies included. */
  readonly searchChannel: (input: {
    readonly channelId: string;
    readonly after: string;
    readonly before: string;
    readonly cursor?: string | undefined;
  }) => Effect.Effect<SlackPage, SlackGatewayError>;
}

/** Reads Slack as the account whose credential the host's login shell holds. */
export class SlackGateway extends Context.Service<
  SlackGateway,
  {
    /**
     * Reads the credential and gives a reader that keeps it for one run. Read for each run and
     * never stored or logged: a desktop launch does not inherit the shell's exports, and the user
     * may have signed in again since the last run.
     */
    readonly open: Effect.Effect<SlackReader, SlackGatewayError>;
  }
>()("t3/catchUp/SlackGateway") {}

const Answer = Schema.Struct({
  error: Schema.optionalKey(Schema.Unknown),
  result: Schema.optionalKey(
    Schema.Struct({
      isError: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
      content: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            type: Schema.optionalKey(Schema.String),
            text: Schema.optionalKey(Schema.String),
          }),
        ),
      ),
    }),
  ),
});
const decodeAnswer = Schema.decodeUnknownOption(Schema.fromJsonString(Answer));
// A read answers with one JSON text block: the messages under one key, the paging note under another.
const Payload = Schema.Struct({
  messages: Schema.optionalKey(Schema.String),
  results: Schema.optionalKey(Schema.String),
  pagination_info: Schema.optionalKey(Schema.String),
});
const decodePayload = Schema.decodeUnknownOption(Schema.fromJsonString(Payload));

/** The address the credential may go to: https only, so it never crosses the network in the clear. */
export function gatewayAddress(value: string): string | null {
  const address = value.trim();
  return URL.canParse(address) && new URL(address).protocol === "https:" ? address : null;
}

/** The JSON-RPC body of an answer, which arrives as plain JSON or as the last `data:` line of a stream. */
export function gatewayAnswerBody(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) return trimmed;
  const data = trimmed
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("data:"));
  return (data.at(-1) ?? "").slice("data:".length).trim();
}

const CURSOR = /cursor:?\s*`([A-Za-z0-9+/=_-]{1,400})`/;
const LAST_PAGE = /^(?:There are no more messages|End of results)\b/;
// Slack's own error codes. Anything else the gateway says stays inside this service: an answer
// could repeat part of the request, and the request carries the credential.
const KNOWN_REFUSALS = new Set([
  "channel_not_found",
  "not_in_channel",
  "thread_not_found",
  "missing_scope",
  "not_authed",
  "invalid_auth",
  "token_expired",
  "token_revoked",
  "account_inactive",
  "access_denied",
  "ratelimited",
  "rate_limited",
]);
const UNREADABLE = "The Slack gateway gave an answer that could not be read.";

/** A read's text and paging out of a raw answer; a fixed sentence when there is none to give. */
export function parseGatewayAnswer(raw: string): SlackPage | string {
  const answer = Option.getOrNull(decodeAnswer(gatewayAnswerBody(raw)));
  if (answer === null || answer.result === undefined) {
    return answer?.error === undefined ? UNREADABLE : "The Slack gateway refused the request.";
  }
  const text = (answer.result.content ?? []).map((block) => block.text ?? "").join("\n");
  if (answer.result.isError === true) {
    const code = /^[a-z_]{1,40}: ([a-z_]{1,40})\s*$/.exec(text.split("\n")[0] ?? "")?.[1];
    return code !== undefined && KNOWN_REFUSALS.has(code)
      ? `The Slack gateway refused the request (${code}).`
      : "The Slack gateway refused the request.";
  }
  const payload = Option.getOrNull(decodePayload(text));
  const body = payload?.messages ?? payload?.results;
  if (body === undefined) return UNREADABLE;
  const paging = payload?.pagination_info ?? "";
  const cursor = CURSOR.exec(paging)?.[1] ?? null;
  return { text: body, cursor, last: cursor === null && LAST_PAGE.test(paging.trim()) };
}

const make = Effect.fn("SlackGateway.make")(function* () {
  const http = yield* HttpClient.HttpClient;
  const environment = yield* HostProcess.Environment;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const failed = (message: string) => new SlackGatewayError({ kind: "failed", message });

  const credential = Effect.gen(function* () {
    const names = [GATEWAY_VARIABLE, AUTH_VARIABLE, CLOUD_ID_VARIABLE];
    const fromShell = names.some((name) => environment[name] === undefined)
      ? yield* readLoginShellVariables(names).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        )
      : {};
    const read = (name: string) => (environment[name] ?? fromShell[name] ?? "").trim();
    const address = gatewayAddress(read(GATEWAY_VARIABLE));
    if (address === null) {
      return yield* new SlackGatewayError({
        kind: "not-set-up",
        message: `No Slack gateway: set ${GATEWAY_VARIABLE} to its https address in the host's login shell.`,
      });
    }
    const header = read(AUTH_VARIABLE);
    if (header === "") {
      return yield* new SlackGatewayError({
        kind: "not-set-up",
        message: `No Slack credential: ${AUTH_VARIABLE} is not set in the host's login shell.`,
      });
    }
    return { address, header, cloudId: read(CLOUD_ID_VARIABLE) };
  });

  // The credential is closed over, not passed, so no span or log of a call can carry it.
  const callWith = ({ address, header, cloudId }: Effect.Success<typeof credential>) =>
    Effect.fn("SlackGateway.call")(function* (
      tool: string,
      args: Readonly<Record<string, string | number>>,
    ) {
      const request = HttpClientRequest.post(address).pipe(
        HttpClientRequest.setHeaders({
          authorization: header,
          ...(cloudId === "" ? {} : { "x-rovodev-cloudid": cloudId }),
          "atl-surface": "rovo",
          accept: "application/json, text/event-stream",
        }),
        HttpClientRequest.bodyJsonUnsafe({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: tool, arguments: args },
        }),
      );
      // A failure's cause can echo the request, credential included; only a fixed sentence leaves.
      const answer = yield* Effect.gen(function* () {
        const response = yield* http.execute(request);
        return { status: response.status, body: yield* response.text };
      }).pipe(
        // A redirect would carry the credential to another host, so one is an error.
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.mapError(() => failed("The Slack gateway could not be reached.")),
        Effect.timeoutOrElse({
          duration: TIMEOUT,
          orElse: () => Effect.fail(failed("The Slack gateway took too long to answer.")),
        }),
      );
      if (answer.status < 200 || answer.status >= 300) {
        return yield* failed(`The Slack gateway answered ${answer.status}.`);
      }
      if (answer.body.length > MAX_ANSWER_CHARS) {
        return yield* failed("The Slack gateway's answer was too long.");
      }
      const page = parseGatewayAnswer(answer.body);
      return typeof page === "string"
        ? yield* new SlackGatewayError({ kind: "refused", message: page })
        : page;
    });

  const withCursor = (cursor: string | undefined) => (cursor === undefined ? {} : { cursor });

  return SlackGateway.of({
    open: Effect.gen(function* () {
      const call = callWith(yield* credential);
      return {
        readChannel: Effect.fn("SlackGateway.readChannel")((input) =>
          call(READ_CHANNEL, {
            channel_id: input.channelId,
            oldest: String(input.oldest),
            latest: String(input.latest),
            limit: 100,
            response_format: "detailed",
            ...withCursor(input.cursor),
          }),
        ),
        readThread: Effect.fn("SlackGateway.readThread")((input) =>
          call(READ_THREAD, {
            channel_id: input.channelId,
            message_ts: input.ts,
            limit: 200,
            ...withCursor(input.cursor),
          }),
        ),
        searchChannel: Effect.fn("SlackGateway.searchChannel")((input) =>
          call(SEARCH, {
            query: `in:<#${input.channelId}> after:${input.after} before:${input.before}`,
            limit: 20,
            ...withCursor(input.cursor),
          }),
        ),
      } satisfies SlackReader;
    }).pipe(Effect.withSpan("SlackGateway.open")),
  });
});

export const layer = Layer.effect(SlackGateway, make()).pipe(Layer.provide(FetchHttpClient.layer));
