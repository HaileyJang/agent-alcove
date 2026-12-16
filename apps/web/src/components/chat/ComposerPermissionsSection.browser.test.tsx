import { type RuntimeMode } from "@t3tools/contracts";
import { useRef, useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerContextPermissions } from "../ComposerContextPermissions";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { CompactComposerControlsMenu } from "./CompactComposerControlsMenu";
import { focusRequestedPermission, useComposerMenuProps } from "./composerEventScope";
import { ComposerCollaborationToggle, ComposerPermissionsSection } from "./ComposerFooterControls";
import { resolveRuntimeModeOption, runtimeModeOptions } from "./runtimeModeConfig";

const options = runtimeModeOptions.map((mode) => resolveRuntimeModeOption(mode));

// Mirrors the overflow menu, which holds the Permissions section.
function OverflowMenu() {
  const [mode, setMode] = useState<RuntimeMode>("full-access");
  const composerMenuProps = useComposerMenuProps();
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Menu onOpenChangeComplete={(open) => focusRequestedPermission(open, triggerRef.current)}>
        <MenuTrigger ref={triggerRef}>More</MenuTrigger>
        <MenuPopup {...composerMenuProps}>
          <ComposerPermissionsSection
            runtimeMode={mode}
            runtimeModeOptions={options}
            onRuntimeModeChange={setMode}
          />
        </MenuPopup>
      </Menu>
      <p role="status">{mode}</p>
    </>
  );
}

it("reaches Permissions with arrow keys, previews, and picks with Enter", async () => {
  await using screen = await render(<OverflowMenu />, { router: false }); // no routes involved
  const trigger = screen.getByRole("button", { name: "More" });
  await userEvent.tab();
  await expect.element(trigger).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  const supervised = page.getByRole("menuitemradio", { name: "Supervised" });
  await expect.element(supervised).toHaveFocus();
  await expect
    .element(supervised)
    .toHaveAccessibleDescription("Ask before commands and file changes.");

  await userEvent.keyboard("{ArrowRight}");
  await expect
    .element(page.getByRole("menuitemradio", { name: "Auto-accept edits" }))
    .toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
  await expect.element(page.getByRole("menuitemradio", { name: "Supervised" })).toHaveFocus();

  await userEvent.keyboard("{ArrowDown}{Enter}");
  await expect.element(screen.getByRole("status")).toHaveTextContent("auto-accept-edits");
  await expect
    .element(page.getByRole("menuitemradio", { name: "Supervised" }))
    .not.toBeInTheDocument();
  await expect.element(trigger).toHaveFocus();
});

function ContextPermissions() {
  const [mode, setMode] = useState<RuntimeMode>("full-access");
  return (
    <ComposerContextPermissions
      environmentId={null}
      runtimeMode={mode}
      supportedRuntimeModes={["approval-required", "full-access"]}
      instanceId={undefined}
      cwd={null}
      onRuntimeModeChange={setMode}
    />
  );
}

it("opens permissions directly from the context strip and applies a supported mode", async () => {
  await using screen = await render(<ContextPermissions />, { router: false }); // no routes involved
  await userEvent.click(screen.getByRole("button", { name: "Permissions: Full access" }));
  await expect
    .element(page.getByRole("menuitemradio", { name: "Full access" }))
    .toHaveAttribute("aria-checked", "true");
  await expect
    .element(page.getByRole("menuitemradio", { name: "Auto", exact: true }))
    .not.toBeInTheDocument();
  await userEvent.click(page.getByRole("menuitemradio", { name: "Supervised" }));
  const trigger = screen.getByRole("button", { name: "Permissions: Supervised" });
  await expect.element(trigger).toBeVisible();
  await expect
    .element(page.getByRole("menuitemradio", { name: "Supervised" }))
    .not.toBeInTheDocument();
  await userEvent.click(trigger);
  await expect
    .element(page.getByRole("menuitemradio", { name: "Supervised" }))
    .toHaveAttribute("aria-checked", "true");
  await userEvent.keyboard("{Escape}");
  await expect.element(trigger).toHaveFocus();
});

// The bar shows one of the two at a time; side by side they show that they share one state.
function CollaborationControls(props: { unavailableReason: string | null }) {
  const [on, setOn] = useState(false);
  return (
    <>
      <ComposerCollaborationToggle
        on={on}
        unavailableReason={props.unavailableReason}
        onChange={setOn}
      />
      <CompactComposerControlsMenu
        runtimeMode="full-access"
        runtimeModeOptions={options}
        showPermissions={false}
        showCollaboration
        collaborationOn={on}
        collaborationUnavailableReason={props.unavailableReason}
        onCollaborationChange={setOn}
        onRuntimeModeChange={() => {}}
      />
    </>
  );
}

it("turns Collaboration on and off from its control and its overflow item, and says why it cannot run", async () => {
  await using screen = await render(<CollaborationControls unavailableReason={null} />, {
    router: false, // no routes involved
  });
  const toggle = screen.getByRole("button", { name: "Collaboration" });
  await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(toggle);
  await expect.element(toggle).toHaveAttribute("aria-pressed", "true");

  await userEvent.click(screen.getByRole("button", { name: "More composer controls" }));
  const item = page.getByRole("menuitemcheckbox", { name: "Collaboration" });
  await expect.element(item).toHaveAttribute("aria-checked", "true");
  await userEvent.click(item);
  await userEvent.keyboard("{Escape}");
  await expect.element(toggle).toHaveAttribute("aria-pressed", "false");

  const reason = "Collaboration needs Codex. Enable it in Settings.";
  await screen.rerender(<CollaborationControls unavailableReason={reason} />);
  await expect.element(toggle).toHaveAttribute("aria-disabled", "true");
  await expect.element(toggle).toHaveAccessibleDescription(reason);
  // It stays focusable so the reason can be read, and activating it cannot turn it on.
  (toggle.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
});
