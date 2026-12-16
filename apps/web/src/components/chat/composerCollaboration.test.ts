import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { providerInstanceEntriesFor } from "../../providerInstances";
import { resolveComposerCollaboration } from "./composerCollaboration";

const provider = (driver: string): ServerProvider => ({
  instanceId: ProviderInstanceId.make(driver),
  driver: ProviderDriverKind.make(driver),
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

const projectId = ProjectId.make("project-1");
const providers = [provider("claudeAgent"), provider("codex"), provider("cursor")];

const resolve = ({
  driver = "claudeAgent",
  available = providers,
  settings = DEFAULT_SERVER_SETTINGS,
  ...rest
}: {
  readonly driver?: string;
  readonly available?: ReadonlyArray<ServerProvider>;
  readonly settings?: typeof DEFAULT_SERVER_SETTINGS;
  readonly supported?: boolean;
  readonly on?: boolean;
  readonly multipleModels?: boolean;
} = {}) =>
  resolveComposerCollaboration({
    supported: true,
    on: true,
    multipleModels: false,
    ...rest,
    leadDriver: ProviderDriverKind.make(driver),
    settings,
    providerInstanceEntries: providerInstanceEntriesFor(available, settings, projectId),
  });

describe("resolveComposerCollaboration", () => {
  it("offers nothing where the server cannot run Collaboration", () => {
    expect(resolve({ supported: false })).toBeNull();
  });

  it("sends only while the toggle is on and the partner can run", () => {
    expect(resolve()).toEqual({ on: true, block: null, sends: true });
    expect(resolve({ driver: "codex" })).toEqual({ on: true, block: null, sends: true });
    expect(resolve({ on: false })).toEqual({ on: false, block: null, sends: false });
  });

  it("keeps the toggle's state but sends nothing while Collaboration is unavailable", () => {
    expect(resolve({ driver: "cursor" })).toEqual({ on: true, block: "lead", sends: false });
    expect(resolve({ multipleModels: true })).toMatchObject({
      block: "multiple-models",
      sends: false,
    });
    // The partner is the other provider, so each lead names the one it is missing.
    expect(resolve({ available: [provider("claudeAgent")] })).toMatchObject({
      block: "codex",
      sends: false,
    });
    expect(resolve({ driver: "codex", available: [provider("codex")] })).toMatchObject({
      block: "claude",
      sends: false,
    });
  });

  it("counts a partner turned off for this project as missing", () => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: {
        [projectId]: {
          providerInstances: { [ProviderInstanceId.make("codex")]: { enabled: false } },
        },
      },
    };
    expect(resolve({ settings })).toMatchObject({ block: "codex", sends: false });
  });

  it("refuses a partner setting that names an instance of the wrong provider", () => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      collaborationCodexModelSelection: {
        instanceId: ProviderInstanceId.make("cursor"),
        model: "auto",
      },
    };
    expect(resolve({ settings })).toMatchObject({ block: "codex", sends: false });
  });
});
