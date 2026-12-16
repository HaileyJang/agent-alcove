// @effect-diagnostics nodeBuiltinImport:off - builds real home layouts and symlinks on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { checkForkHome, claimForkHome, isForkHomeRefusedError } from "./forkHome.ts";

const roots: string[] = [];

/** A fake home directory holding a T3 Code home with a live database. */
function makeHome() {
  const homeDirectory = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "alcove-forkhome-")),
  );
  roots.push(homeDirectory);
  const upstreamHome = NodePath.join(homeDirectory, ".t3");
  NodeFS.mkdirSync(NodePath.join(upstreamHome, "userdata"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(upstreamHome, "userdata", "statev2.sqlite"), "upstream");
  return { homeDirectory, upstreamHome, forkHome: NodePath.join(homeDirectory, ".agent-alcove") };
}

const listing = (directory: string) =>
  NodeFS.existsSync(directory)
    ? NodeFS.readdirSync(directory, { recursive: true }).toSorted()
    : null;

const refusal = (run: () => void) => {
  try {
    run();
  } catch (error) {
    if (isForkHomeRefusedError(error)) return error.reason;
    throw error;
  }
  return null;
};

afterEach(() => {
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

describe("checkForkHome", () => {
  it("refuses T3 Code's home, a path inside it, and a symlink alias to it", () => {
    const { homeDirectory, upstreamHome } = makeHome();
    const alias = NodePath.join(homeDirectory, "alias");
    NodeFS.symlinkSync(upstreamHome, alias);

    for (const baseDir of [upstreamHome, NodePath.join(upstreamHome, "nested"), alias]) {
      expect(refusal(() => checkForkHome({ homeDirectory, baseDir }))).toBe("upstream-home");
    }
  });

  it("refuses a marked home whose state directory links into T3 Code's home", () => {
    const { homeDirectory, upstreamHome, forkHome } = makeHome();
    claimForkHome({ homeDirectory, baseDir: forkHome });
    NodeFS.symlinkSync(
      NodePath.join(upstreamHome, "userdata"),
      NodePath.join(forkHome, "userdata"),
    );

    expect(refusal(() => checkForkHome({ homeDirectory, baseDir: forkHome }))).toBe(
      "upstream-home",
    );
    expect(refusal(() => claimForkHome({ homeDirectory, baseDir: forkHome }))).toBe(
      "upstream-home",
    );
  });

  it.each([
    ["userdata", "statev2.sqlite"],
    ["userdata", "state.sqlite"],
    ["dev", "statev2.sqlite"],
    ["dev", "state.sqlite"],
  ])("refuses an unmarked directory that holds %s/%s", (stateName, databaseName) => {
    const { homeDirectory } = makeHome();
    const baseDir = NodePath.join(homeDirectory, "custom");
    NodeFS.mkdirSync(NodePath.join(baseDir, stateName), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(baseDir, stateName, databaseName), "someone else's");

    expect(refusal(() => claimForkHome({ homeDirectory, baseDir }))).toBe("foreign-state");
    expect(NodeFS.existsSync(NodePath.join(baseDir, ".agent-alcove-home"))).toBe(false);
  });

  it("accepts an empty or missing directory without writing to it", () => {
    const { homeDirectory, forkHome } = makeHome();
    const empty = NodePath.join(homeDirectory, "empty");
    NodeFS.mkdirSync(empty);

    checkForkHome({ homeDirectory, baseDir: empty });
    checkForkHome({ homeDirectory, baseDir: forkHome });

    expect(listing(empty)).toEqual([]);
    expect(listing(forkHome)).toBeNull();
  });
});

describe("claimForkHome", () => {
  it("marks a fresh home, and keeps accepting it once it holds a database", () => {
    const { homeDirectory, upstreamHome, forkHome } = makeHome();
    const upstreamBefore = listing(upstreamHome);

    claimForkHome({ homeDirectory, baseDir: forkHome });
    NodeFS.mkdirSync(NodePath.join(forkHome, "userdata"));
    NodeFS.writeFileSync(NodePath.join(forkHome, "userdata", "statev2.sqlite"), "ours");
    claimForkHome({ homeDirectory, baseDir: forkHome });
    checkForkHome({ homeDirectory, baseDir: forkHome });

    expect(listing(forkHome)).toEqual([
      ".agent-alcove-home",
      "userdata",
      "userdata/statev2.sqlite",
    ]);
    expect(listing(upstreamHome)).toEqual(upstreamBefore);
  });
});
