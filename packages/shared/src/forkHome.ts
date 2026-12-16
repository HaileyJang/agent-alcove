// @effect-diagnostics nodeBuiltinImport:off - Runs synchronously in the desktop's main process before any Effect runtime exists, and must resolve symlinks.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Schema from "effect/Schema";

/** Agent Alcove's own data directory, in the home directory. It never shares one with T3 Code. */
export const FORK_HOME_DIRECTORY_NAME = ".agent-alcove";
/** The override a person sets. `T3CODE_HOME` stays the desktop's handoff to its own backend. */
export const FORK_HOME_ENVIRONMENT_VARIABLE = "AGENT_ALCOVE_HOME";

const UPSTREAM_HOME_DIRECTORY_NAME = ".t3";
/** Its presence in a data directory says Agent Alcove made that directory. */
export const FORK_HOME_MARKER_FILE_NAME = ".agent-alcove-home";
export const FORK_HOME_MARKER_TEXT =
  "This directory holds Agent Alcove's data. Do not point T3 Code at it.\n";
const STATE_DIRECTORY_NAMES = ["userdata", "dev"] as const;
const DATABASE_FILE_NAMES = ["statev2.sqlite", "state.sqlite"] as const;

export class ForkHomeRefusedError extends Schema.TaggedError<ForkHomeRefusedError>()(
  "ForkHomeRefusedError",
  {
    reason: Schema.Literals(["upstream-home", "foreign-state"]),
    resourcePath: Schema.String,
  },
) {
  override get message() {
    return this.reason === "upstream-home"
      ? `Agent Alcove will not use ${this.resourcePath}: it is, or points into, T3 Code's data directory. Unset ${FORK_HOME_ENVIRONMENT_VARIABLE} and T3CODE_HOME to use ~/${FORK_HOME_DIRECTORY_NAME}, or choose an empty directory.`
      : `Agent Alcove will not use this data directory: ${this.resourcePath} was not created by Agent Alcove. Choose an empty directory.`;
  }
}

export const isForkHomeRefusedError = Schema.is(ForkHomeRefusedError);

/** T3 Code's own data directory, which Agent Alcove never reads from or writes to. */
export const upstreamHomePath = (homeDirectory: string): string =>
  NodePath.join(homeDirectory, UPSTREAM_HOME_DIRECTORY_NAME);

export interface ForkHomeInput {
  readonly homeDirectory: string;
  readonly baseDir: string;
}

const isMissing = (error: unknown): boolean =>
  error instanceof Error &&
  "code" in error &&
  (error.code === "ENOENT" || error.code === "ENOTDIR");

/** Follows symlinks through the part of `target` that exists; the rest is appended as written. */
function resolveThroughSymlinks(target: string): string {
  let current = NodePath.resolve(target);
  const missing: string[] = [];
  for (;;) {
    try {
      return NodePath.join(NodeFS.realpathSync.native(current), ...missing);
    } catch (error) {
      if (!isMissing(error)) throw error;
      const parent = NodePath.dirname(current);
      if (parent === current) return NodePath.join(current, ...missing);
      missing.unshift(NodePath.basename(current));
      current = parent;
    }
  }
}

function isInside(target: string, directory: string): boolean {
  const relative = NodePath.relative(directory, target);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
}

/**
 * Throws `ForkHomeRefusedError` when `baseDir` is not Agent Alcove's to use. It never writes.
 * The base directory and both state directories under it are followed through symlinks, so a
 * link into T3 Code's home is refused even from a directory Agent Alcove created.
 */
export function checkForkHome(input: ForkHomeInput): void {
  const upstreamHome = upstreamHomePath(input.homeDirectory);
  const upstreamHomes = [upstreamHome, resolveThroughSymlinks(upstreamHome)];
  const openedPaths = [
    input.baseDir,
    ...STATE_DIRECTORY_NAMES.map((name) => NodePath.join(input.baseDir, name)),
  ];
  for (const openedPath of openedPaths) {
    const resolved = resolveThroughSymlinks(openedPath);
    if (upstreamHomes.some((home) => isInside(resolved, home))) {
      throw new ForkHomeRefusedError({ reason: "upstream-home", resourcePath: openedPath });
    }
  }
  if (NodeFS.existsSync(NodePath.join(input.baseDir, FORK_HOME_MARKER_FILE_NAME))) return;
  for (const stateName of STATE_DIRECTORY_NAMES) {
    for (const databaseName of DATABASE_FILE_NAMES) {
      const databasePath = NodePath.join(input.baseDir, stateName, databaseName);
      if (NodeFS.existsSync(databasePath)) {
        throw new ForkHomeRefusedError({ reason: "foreign-state", resourcePath: databasePath });
      }
    }
  }
}

/** Checks `baseDir`, then marks it as Agent Alcove's before any state is created in it. */
export function claimForkHome(input: ForkHomeInput): void {
  checkForkHome(input);
  NodeFS.mkdirSync(input.baseDir, { recursive: true });
  try {
    NodeFS.writeFileSync(
      NodePath.join(input.baseDir, FORK_HOME_MARKER_FILE_NAME),
      FORK_HOME_MARKER_TEXT,
      { flag: "wx" },
    );
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
}
