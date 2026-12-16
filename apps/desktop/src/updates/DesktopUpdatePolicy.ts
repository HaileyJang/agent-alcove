/**
 * DesktopUpdatePolicy - what the desktop updater may do. In Agent Alcove that is nothing.
 *
 * @module DesktopUpdatePolicy
 */
import type { ManagedUpdatesMode } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

export interface UpdatePolicy {
  readonly mode: ManagedUpdatesMode;
  readonly feedUrl: string | undefined;
  readonly allowNightly: boolean;
  /** Why the updater is restricted, shown in place of update actions; `null` when unmanaged. */
  readonly message: string | null;
}

export class DesktopUpdatePolicy extends Context.Service<DesktopUpdatePolicy, UpdatePolicy>()(
  "@t3tools/desktop/updates/DesktopUpdatePolicy",
) {}

export const unmanagedUpdatePolicy: UpdatePolicy = {
  mode: "auto",
  feedUrl: undefined,
  allowNightly: true,
  message: null,
};

/**
 * Agent Alcove has no update feed of its own, and T3 Code's would replace it with T3 Code, so
 * the updater is always off. A newer build comes from rebuilding the fork.
 */
const forkUpdatePolicy: UpdatePolicy = {
  mode: "off",
  feedUrl: undefined,
  allowNightly: false,
  message:
    "Updates are off: Agent Alcove is an unofficial fork with no update feed. Rebuild it from source to update.",
};

export const layer = Layer.succeed(DesktopUpdatePolicy, forkUpdatePolicy);

export const layerTest = (policy: UpdatePolicy = unmanagedUpdatePolicy) =>
  Layer.succeed(DesktopUpdatePolicy, policy);
