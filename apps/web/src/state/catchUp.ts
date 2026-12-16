import { useAtomValue } from "@effect/atom-react";
import { createCatchUpEnvironmentAtoms } from "@t3tools/client-runtime/state/catch-up";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations, environmentSummaries } from "./presentation";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { serverEnvironment } from "./server";

export const catchUpEnvironment = createCatchUpEnvironmentAtoms(connectionAtomRuntime, {
  settingsAtom: serverEnvironment.settingsValueAtom,
});

// A catch-up is read with one machine's credentials: this computer's server, else a connected
// one that offers them.
const catchUpEnvironmentIdAtom = Atom.make((get): EnvironmentId | null => {
  const primary = get(primaryEnvironmentIdAtom);
  if (primary !== null) return primary;
  const configs = get(environmentPresentations.serverConfigsAtom);
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  return (
    connected.find((id) => configs.get(id)?.environment.capabilities.catchUp === true) ??
    connected[0] ??
    null
  );
}).pipe(Atom.withLabel("web-catch-up-environment-id"));

const catchUpSupportedAtom = Atom.make((get) => {
  const environmentId = get(catchUpEnvironmentIdAtom);
  return (
    environmentId !== null &&
    get(environmentPresentations.serverConfigsAtom).get(environmentId)?.environment.capabilities
      .catchUp === true
  );
}).pipe(Atom.withLabel("web-catch-up-supported"));

export function useCatchUpEnvironmentId(): EnvironmentId | null {
  return useAtomValue(catchUpEnvironmentIdAtom);
}

export function useCatchUpSupported(): boolean {
  return useAtomValue(catchUpSupportedAtom);
}
