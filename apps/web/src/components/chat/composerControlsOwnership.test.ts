import { describe, expect, it } from "vite-plus/test";

import { resolveComposerControlsOwnership } from "./composerControlsOwnership";

const base = {
  matchesDefault: true,
  collapsed: false,
  showCollaboration: false,
  measuredHiddenBlockCount: 0,
};

describe("resolveComposerControlsOwnership", () => {
  it("shows a labelled chip that owns composer.mode when the mode differs", () => {
    const result = resolveComposerControlsOwnership({ ...base, matchesDefault: false });
    expect(result).toMatchObject({
      accessDisplay: "label",
      showModeBlock: true,
      pickerOwnsModeShortcut: false,
    });
  });

  it("keeps the Collaboration toggle live in its block or in the overflow, never both", () => {
    const shown = { ...base, matchesDefault: false, showCollaboration: true };
    // The permissions chip trails the toggle, so it overflows first.
    expect(resolveComposerControlsOwnership(shown)).toMatchObject({
      hiddenBlockIds: [],
      overflowShowsCollaboration: false,
    });
    expect(
      resolveComposerControlsOwnership({ ...shown, measuredHiddenBlockCount: 1 }),
    ).toMatchObject({
      hiddenBlockIds: ["mode"],
      overflowShowsCollaboration: false,
      overflowShowsPermissions: true,
    });
    expect(
      resolveComposerControlsOwnership({ ...shown, measuredHiddenBlockCount: 2 }),
    ).toMatchObject({
      hiddenBlockIds: ["collaboration", "mode"],
      overflowShowsCollaboration: true,
      overflowShowsPermissions: true,
    });
    // Alone in the row, the toggle is the block that overflows.
    expect(
      resolveComposerControlsOwnership({
        ...base,
        showCollaboration: true,
        measuredHiddenBlockCount: 1,
      }),
    ).toMatchObject({
      hiddenBlockIds: ["collaboration"],
      overflowShowsCollaboration: true,
      overflowShowsPermissions: false,
    });
    // A count measured before a block left the row cannot hide more than is there.
    expect(
      resolveComposerControlsOwnership({ ...base, measuredHiddenBlockCount: 2 }),
    ).toMatchObject({ hiddenBlockCount: 0, overflowShowsCollaboration: false });
  });
});
