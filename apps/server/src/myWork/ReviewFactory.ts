import {
  ReviewFactoryAck,
  type ReviewFactoryCommand,
  ReviewFactoryDetail,
  type ReviewFactoryQuery,
  type ReviewFactoryReveal,
  ReviewFactoryView,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The coordinator only accepts HTTP over a local Unix socket.
import * as NodeHttp from "node:http";

import type { AuthenticatedSession } from "../auth/EnvironmentAuth.ts";

type Session = Pick<AuthenticatedSession, "subject" | "sessionId">;
export class ReviewFactory extends Context.Service<
  ReviewFactory,
  {
    readonly view: (
      session: Session,
      input: typeof ReviewFactoryQuery.Type,
    ) => Effect.Effect<typeof ReviewFactoryView.Type>;
    readonly reveal: (
      session: Session,
      input: typeof ReviewFactoryReveal.Type,
    ) => Effect.Effect<ReviewFactoryDetail>;
    readonly command: (
      session: Session,
      input: ReviewFactoryCommand,
    ) => Effect.Effect<typeof ReviewFactoryAck.Type>;
  }
>()("t3/myWork/ReviewFactory") {}

class SocketUnavailable extends Schema.TaggedError<SocketUnavailable>()(
  "FactorySocketUnavailable",
  { cause: Schema.Defect() },
) {}
const encodeBody = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const env = yield* HostProcess.Environment;
  const socketPath = path.join(
    env.ALCOVE_FACTORY_HOME || path.join(home, ".local", "state", "alcove-review-factory"),
    "control.sock",
  );
  const send = Effect.fn("ReviewFactory.send")(function* (
    session: Session,
    op: string,
    input: unknown,
  ) {
    const body = yield* encodeBody({
      session: session.sessionId,
      subject: session.subject,
      op,
      input,
    });
    // Only the host can reach the coordinator socket. The caller cannot supply a session or destination.
    return yield* Effect.tryPromise({
      try: (signal) =>
        new Promise<string>((resolve, reject) => {
          const req = NodeHttp.request(
            { socketPath, path: "/factory", method: "POST", signal, timeout: 30000 },
            (res) => {
              let text = "";
              res.setEncoding("utf8");
              res.on("data", (chunk: string) => {
                text += chunk;
                if (text.length > 2_000_000) res.destroy(new Error("Factory response too large"));
              });
              res.on("error", reject);
              res.on("end", () => resolve(text));
            },
          );
          req.on("timeout", () => req.destroy(new Error("Factory timeout")));
          req.on("error", reject);
          req.end(body);
        }),
      catch: (cause) => new SocketUnavailable({ cause }),
    });
  });
  return ReviewFactory.of({
    view: Effect.fn("ReviewFactory.view")((session, input) =>
      send(session, "view", input).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(ReviewFactoryView))),
        Effect.orElseSucceed(() => null),
      ),
    ),
    reveal: Effect.fn("ReviewFactory.reveal")((session, input) =>
      send(session, "reveal", input).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(ReviewFactoryDetail))),
        Effect.orElseSucceed(() => ({ status: "unavailable" as const })),
      ),
    ),
    command: Effect.fn("ReviewFactory.command")((session, input) =>
      send(session, "command", input).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(ReviewFactoryAck))),
        Effect.orElseSucceed(() => "unavailable" as const),
      ),
    ),
  });
});
export const layer = Layer.effect(ReviewFactory, make);
