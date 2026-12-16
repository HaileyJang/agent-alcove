// @effect-diagnostics nodeBuiltinImport:off - tests use POSIX path joining to match the Linux startup boundary.
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";

import {
  restoreEarlyLinuxDeviceScaleFactor,
  resolveEarlyHomeRefusal,
  resolveEarlyLinuxPasswordStorePreference,
  resolveLinuxDisableFeaturesSwitch,
} from "./DesktopEarlyElectronStartup.ts";

describe("DesktopEarlyElectronStartup", () => {
  const joinPath = NodePath.posix.join;

  it("reads the persisted linux password-store preference before Electron is ready", () => {
    const preference = resolveEarlyLinuxPasswordStorePreference({
      env: { AGENT_ALCOVE_HOME: "/home/user/.t3-test" },
      homeDirectory: "/home/user",
      joinPath,
      readFileString: (path) => {
        assert.equal(path, "/home/user/.t3-test/userdata/desktop-settings.json");
        return JSON.stringify({ linuxPasswordStore: "kwallet6" });
      },
    });

    assert.equal(preference, "kwallet6");
  });

  it("ignores an inherited T3CODE_HOME and refuses T3 Code's home when it is chosen by name", () => {
    const homeDirectory = "/nonexistent/alice";
    const settingsPath = (env: NodeJS.ProcessEnv) => {
      let read = "";
      resolveEarlyLinuxPasswordStorePreference({
        env,
        homeDirectory,
        joinPath,
        readFileString: (path) => {
          read = path;
          return "{}";
        },
      });
      return read;
    };
    const inherited = { T3CODE_HOME: "/nonexistent/alice/.t3" };

    assert.equal(
      settingsPath(inherited),
      "/nonexistent/alice/.agent-alcove/userdata/desktop-settings.json",
    );
    assert.equal(resolveEarlyHomeRefusal({ env: inherited, homeDirectory, joinPath }), null);
    assert.equal(
      settingsPath({ ...inherited, AGENT_ALCOVE_HOME: "/nonexistent/chosen" }),
      "/nonexistent/chosen/userdata/desktop-settings.json",
    );
    assert.equal(
      resolveEarlyHomeRefusal({
        env: { AGENT_ALCOVE_HOME: "/nonexistent/alice/.t3" },
        homeDirectory,
        joinPath,
      })?.reason,
      "upstream-home",
    );
  });

  it("falls back to auto when the early settings document is missing or invalid", () => {
    const preference = resolveEarlyLinuxPasswordStorePreference({
      env: {},
      homeDirectory: "/home/user",
      joinPath,
      readFileString: () => {
        throw new Error("missing");
      },
    });

    assert.equal(preference, "auto");
  });

  describe("resolveLinuxDisableFeaturesSwitch", () => {
    const hyprland = { XDG_CURRENT_DESKTOP: "Hyprland", XDG_SESSION_TYPE: "wayland" };
    const releaseCommits: Record<string, string> = {
      "0.48.0": "5ee35f914f921e5696030698e74fb5566a804768",
      "0.48.1": "29e2e59fdbab8ed2cc23a20e3c6043d5decb5cdc",
      "0.50.1": "4e242d086e20b32951fdc0ebcbfb4d41b5be8dcc",
    };
    const hyprctlVersion =
      (version: string, overrides: Record<string, unknown> = {}) =>
      () =>
        JSON.stringify({
          commit: releaseCommits[version] ?? "0123456789abcdef0123456789abcdef01234567",
          version,
          dirty: false,
          tag: `v${version}`,
          flags: [],
          ...overrides,
        });
    const brokenHyprland = {
      env: hyprland,
      ozonePlatform: "wayland",
      enableFeatures: null,
      disableFeatures: null,
      readHyprctlVersionJson: hyprctlVersion("0.48.1"),
    };

    it.each(["0.48.0"])("disables the color manager on Hyprland %s", (version) => {
      assert.equal(
        resolveLinuxDisableFeaturesSwitch({
          ...brokenHyprland,
          readHyprctlVersionJson: hyprctlVersion(version),
        }),
        "FontDataServiceLinux,WaylandWpColorManagerV1",
      );
    });

    it("disables the font data service on every Linux session, keeping the user's list", () => {
      const session = { ...brokenHyprland, env: {}, ozonePlatform: "x11" };
      assert.equal(resolveLinuxDisableFeaturesSwitch(session), "FontDataServiceLinux");
      assert.equal(
        resolveLinuxDisableFeaturesSwitch({ ...session, disableFeatures: "Foo" }),
        "Foo,FontDataServiceLinux",
      );
      assert.equal(
        resolveLinuxDisableFeaturesSwitch({ ...session, enableFeatures: "FontDataServiceLinux" }),
        null,
      );
    });
  });
});

describe("Linux device scale persistence failures", () => {
  const input = {
    env: { AGENT_ALCOVE_HOME: "/isolated" },
    homeDirectory: "/home/user",
    joinPath: NodePath.posix.join,
  };

  it("keeps startup available with default scaling when saved state cannot be read", () => {
    const applied: Array<[string, string]> = [];
    restoreEarlyLinuxDeviceScaleFactor({
      ...input,
      commandLine: {
        hasSwitch: () => false,
        getSwitchValue: () => "",
        appendSwitch: (name, value) => applied.push([name, value]),
      },
      readFileString: () => {
        throw new Error("ENOENT");
      },
      writeFileString: () => {},
    });
    assert.deepEqual(applied, []);
  });
});
