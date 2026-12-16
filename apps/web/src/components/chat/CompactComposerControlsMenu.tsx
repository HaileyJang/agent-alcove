import type { RuntimeMode } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { memo, useId, useRef } from "react";
import { EllipsisIcon } from "lucide-react";
import { Menu, MenuCheckboxItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { ComposerControl, ComposerControlIcon } from "./ComposerControl";
import { focusRequestedPermission, useComposerMenuProps } from "./composerEventScope";
import { useComposerMenuState } from "./useComposerMenuState";
import { ComposerPermissionsSection, type RuntimeModeOption } from "./ComposerFooterControls";

export const CompactComposerControlsMenu = memo(function CompactComposerControlsMenu(props: {
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  showPermissions: boolean;
  /** The Collaboration toggle joins the overflow only while its own block is in it. */
  showCollaboration: boolean;
  collaborationOn: boolean;
  /** Why Collaboration cannot run here; null when it can. */
  collaborationUnavailableReason: string | null;
  onCollaborationChange: (on: boolean) => void;
  size?: "sm" | "xs";
  /** Close the portaled popup when its trigger hides. */
  hidden?: boolean;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const composerFloatingLayerProps = useComposerMenuProps();
  const size = props.size ?? "sm";
  const [open, setOpen] = useComposerMenuState(props.hidden);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const collaborationReasonId = useId();
  const collaborationReason = props.collaborationUnavailableReason;

  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => focusRequestedPermission(isOpen, triggerRef.current)}
    >
      <MenuTrigger
        render={
          <ComposerControl
            ref={triggerRef}
            size={size}
            className="shrink-0"
            aria-label={gt`More composer controls`}
            data-composer-shortcut={props.showPermissions ? "composer.mode" : undefined}
          />
        }
      >
        <ComposerControlIcon icon={EllipsisIcon} size={size} />
      </MenuTrigger>
      <MenuPopup align="start" {...composerFloatingLayerProps}>
        {props.showCollaboration ? (
          <>
            <MenuCheckboxItem
              checked={props.collaborationOn}
              disabled={collaborationReason !== null && !props.collaborationOn}
              aria-describedby={collaborationReason === null ? undefined : collaborationReasonId}
              onCheckedChange={props.onCollaborationChange}
            >
              {gt`Collaboration`}
            </MenuCheckboxItem>
            {collaborationReason === null ? null : (
              <p
                id={collaborationReasonId}
                className="max-w-72 px-2 pb-1.5 text-muted-foreground text-xs"
              >
                {collaborationReason}
              </p>
            )}
            {props.showPermissions ? <MenuSeparator /> : null}
          </>
        ) : null}
        {props.showPermissions ? (
          <ComposerPermissionsSection
            runtimeMode={props.runtimeMode}
            runtimeModeOptions={props.runtimeModeOptions}
            onRuntimeModeChange={props.onRuntimeModeChange}
          />
        ) : null}
      </MenuPopup>
    </Menu>
  );
});
