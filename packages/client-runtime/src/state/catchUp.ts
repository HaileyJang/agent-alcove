import {
  WS_METHODS,
  type CatchUpRun,
  type EnvironmentId,
  type ServerSettings,
  type ThreadId,
} from "@t3tools/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";

import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { request } from "../rpc/client.ts";

const NO_INPUT = {};

// While the server collects, the thread list holds nothing that changes, so the run is polled.
const COLLECTING_REFRESH_MS = 4_000;

/**
 * Catch-ups of one environment: whether a run can start, the runs, and the start itself. One
 * start may be under way per environment at a time.
 */
export function createCatchUpEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options: {
    /**
     * The environment's settings as the client holds them. `catchUp.get` answers from them (what
     * is missing, where the last catch-up ended), so a change to them reads it again.
     */
    readonly settingsAtom: (environmentId: EnvironmentId) => Atom.Atom<ServerSettings | null>;
  },
) {
  const query = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:catch-up:get",
    tag: WS_METHODS.catchUpGet,
    staleTimeMs: 0,
    refreshTrigger: ({ environmentId }) => {
      const settings = options.settingsAtom(environmentId);
      return Atom.make((get) => JSON.stringify(get(settings)?.catchUp ?? null));
    },
  });
  const get = (environmentId: EnvironmentId) => query({ environmentId, input: NO_INPUT });
  const runQuery = createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:catch-up:run",
    refreshIntervalMs: COLLECTING_REFRESH_MS,
    isFinal: (run: CatchUpRun | null) => run?.state !== "collecting",
    execute: (input: { readonly threadId: ThreadId; readonly revision: string }) =>
      request(WS_METHODS.catchUpGetRun, { threadId: input.threadId }),
  });

  return {
    get,
    refresh(registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) {
      registry.refresh(get(environmentId));
    },
    /**
     * Where a run stands and what it reported. `revision` is the run's thread as the caller sees
     * it: a change reads the run again, so a finished run replaces a running one.
     */
    run: (environmentId: EnvironmentId, threadId: ThreadId, revision: string) =>
      runQuery({ environmentId, input: { threadId, revision } }),
    start: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:catch-up:start",
      tag: WS_METHODS.catchUpStart,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
    }),
  };
}
