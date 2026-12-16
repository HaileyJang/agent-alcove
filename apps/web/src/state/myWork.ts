import { useAtomValue } from "@effect/atom-react";
import { createMyWorkEnvironmentAtoms } from "@t3tools/client-runtime/state/my-work";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations, environmentSummaries } from "./presentation";
import { useEnvironmentScope } from "./session";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";

export const myWorkEnvironment = createMyWorkEnvironmentAtoms(connectionAtomRuntime);

// The lists belong to the account signed in on one machine: this computer's server, else a
// connected one that offers them.
const myWorkEnvironmentIdAtom = Atom.make((get): EnvironmentId | null => {
  const primary = get(primaryEnvironmentIdAtom);
  if (primary !== null) return primary;
  const configs = get(environmentPresentations.serverConfigsAtom);
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  return (
    connected.find((id) => configs.get(id)?.environment.capabilities.myWork === true) ??
    connected[0] ??
    null
  );
}).pipe(Atom.withLabel("web-my-work-environment-id"));

const myWorkCapabilitiesAtom = Atom.make((get) => {
  const environmentId = get(myWorkEnvironmentIdAtom);
  return environmentId === null
    ? undefined
    : get(environmentPresentations.serverConfigsAtom).get(environmentId)?.environment.capabilities;
}).pipe(Atom.withLabel("web-my-work-capabilities"));

export function useMyWorkEnvironmentId(): EnvironmentId | null {
  return useAtomValue(myWorkEnvironmentIdAtom);
}

export function useMyWorkSupported(): boolean {
  return useAtomValue(myWorkCapabilitiesAtom, (capabilities) => capabilities?.myWork === true);
}

export function useReviewFactorySupported(): boolean {
  const environmentId = useMyWorkEnvironmentId();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const supported = useAtomValue(
    myWorkCapabilitiesAtom,
    (capabilities) => capabilities?.reviewFactory === true,
  );
  return canRead && supported;
}
