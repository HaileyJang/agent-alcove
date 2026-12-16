import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";

const TWG_TIMEOUT = Duration.seconds(12);
const TWG_ERROR_DETAIL_MAX_LENGTH = 200;

export class TwgCliError extends Schema.TaggedError<TwgCliError>()("TwgCliError", {
  kind: Schema.Literals(["cli-missing", "signed-out", "failed"]),
  message: Schema.String,
}) {}

export interface TwgOutput {
  readonly stdout: string;
  /** The answer was longer than the cap; `stdout` holds its first part. */
  readonly truncated: boolean;
}

/**
 * Runs the Teamwork Graph CLI as the account that is signed in on this machine. Callers pass
 * fixed argument lists; nothing here goes through a shell.
 */
export class TwgCli extends Context.Service<
  TwgCli,
  {
    readonly run: (input: {
      readonly args: ReadonlyArray<string>;
      readonly maxOutputBytes: number;
    }) => Effect.Effect<TwgOutput, TwgCliError>;
  }
>()("t3/myWork/TwgCli") {}

const firstLine = (text: string) =>
  (text.split("\n").find((line) => line.trim() !== "") ?? "")
    .trim()
    .slice(0, TWG_ERROR_DETAIL_MAX_LENGTH);

const SIGNED_OUT = /AUTH_INVALID|AUTH_REQUIRED|not (?:logged|signed) in|twg login/i;

const make = Effect.fn("TwgCli.make")(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const homeDirectory = yield* HostProcess.HomeDirectory;

  // A server started from the Dock has no login-shell PATH, and twg installs itself here.
  const installed = path.join(homeDirectory, ".local", "bin", "twg");
  const resolve = resolveCommandPath("twg").pipe(
    Effect.flatMap((onPath) =>
      onPath !== null
        ? Effect.succeed<string | null>(onPath)
        : fs.exists(installed).pipe(
            Effect.map((exists) => (exists ? installed : null)),
            Effect.orElseSucceed(() => null),
          ),
    ),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
  );

  return TwgCli.of({
    run: Effect.fn("TwgCli.run")(function* (input) {
      const command = yield* resolve;
      if (command === null) {
        return yield* new TwgCliError({
          kind: "cli-missing",
          message: "The twg CLI was not found on PATH or in ~/.local/bin.",
        });
      }
      const output = yield* runner
        .run({
          command,
          // `--mode user` keeps the plain output even when the server inherited agent defaults.
          args: [...input.args, "--mode", "user"],
          timeout: TWG_TIMEOUT,
          timeoutBehavior: "timedOutResult",
          maxOutputBytes: input.maxOutputBytes,
          outputMode: "truncate",
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new TwgCliError({ kind: "failed", message: `twg could not run (${error._tag}).` }),
          ),
        );
      if (output.timedOut) {
        return yield* new TwgCliError({
          kind: "failed",
          message: `twg did not answer within ${Duration.toSeconds(TWG_TIMEOUT)} seconds.`,
        });
      }
      if (output.code !== 0) {
        const detail = firstLine(output.stderr) || firstLine(output.stdout);
        return yield* new TwgCliError(
          SIGNED_OUT.test(`${output.stderr}\n${output.stdout}`)
            ? { kind: "signed-out", message: "twg is signed out. Run `twg login`." }
            : { kind: "failed", message: detail === "" ? "twg failed." : `twg failed: ${detail}` },
        );
      }
      return { stdout: output.stdout, truncated: output.stdoutTruncated };
    }),
  });
});

export const layer = Layer.effect(TwgCli, make()).pipe(Layer.provide(ProcessRunner.layer));
