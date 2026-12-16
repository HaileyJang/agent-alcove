import {
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveNewThreadModel } from "./myWorkReviewModel";

const provider = (
  driver: string,
  availability: ServerProvider["availability"] = "available",
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(driver),
  driver: ProviderDriverKind.make(driver),
  availability,
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
});

const selection = (driver: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(driver),
  model: `${driver}-model`,
});

const resolve = (input: {
  readonly providers?: ReadonlyArray<ServerProvider>;
  readonly defaultModelSelection?: ModelSelection;
  readonly stickySelection?: ModelSelection;
}) =>
  resolveNewThreadModel({
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      defaultModelSelection: input.defaultModelSelection ?? null,
    },
    providers: input.providers ?? [provider("claudeAgent"), provider("codex")],
    project: null,
    stickySelection: input.stickySelection ?? null,
    now: 0,
  });

describe("resolveNewThreadModel", () => {
  it("prefers the configured default, then the last picked model, then the first provider", () => {
    expect(
      resolve({
        defaultModelSelection: selection("codex"),
        stickySelection: selection("claudeAgent"),
      }),
    ).toEqual({ selection: selection("codex"), driver: "codex" });
    expect(resolve({ stickySelection: selection("codex") })).toEqual({
      selection: selection("codex"),
      driver: "codex",
    });
    expect(resolve({})?.driver).toBe("claudeAgent");
  });

  it("gives way to a usable provider when the choice cannot run", () => {
    expect(
      resolve({
        providers: [provider("claudeAgent"), provider("codex", "unavailable")],
        defaultModelSelection: selection("codex"),
      })?.driver,
    ).toBe("claudeAgent");
    expect(resolve({ providers: [], stickySelection: selection("codex") })).toBeNull();
  });
});
