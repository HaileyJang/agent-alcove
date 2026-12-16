import {
  WS_METHODS,
  type EnvironmentId,
  type MyWorkGetInput,
  type MyWorkPullRequestRef,
  type MyWorkResult,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { Atom, AtomRegistry } from "effect/reactivity";

import { createEnvironmentQueryAtomFamily, createEnvironmentRpcCommand } from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { request } from "../rpc/client.ts";

/** One pull request as a string: names its row, its pending review and its single flight. */
export function myWorkPullRequestKey({ workspace, repo, number }: MyWorkPullRequestRef): string {
  return `${workspace}/${repo}#${number}`;
}

const NO_INPUT: MyWorkGetInput = {};

/**
 * The host account's review requests and assigned Jira work. The server answers from a short
 * cache, so the client reuses a result for a minute and asks the sources again only on an
 * explicit refresh. One review may start per pull request at a time.
 */
export function createMyWorkEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  // Environments owed an explicit refresh: their next read asks the server to skip its cache.
  const pendingRefreshes = new WeakMap<AtomRegistry.AtomRegistry, Map<EnvironmentId, symbol>>();
  type GetRequest = ReturnType<typeof request<typeof WS_METHODS.myWorkGet>>;
  const query = createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:my-work:get",
    staleTimeMs: 60_000,
    execute: Effect.fnUntraced(function* (
      input: MyWorkGetInput,
    ): Effect.fn.Return<
      MyWorkResult,
      Effect.Error<GetRequest>,
      Effect.Services<GetRequest> | AtomRegistry.AtomRegistry
    > {
      const {
        target: { environmentId },
      } = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      const pending = pendingRefreshes.get(yield* AtomRegistry.AtomRegistry);
      const intent = pending?.get(environmentId);
      if (pending === undefined || intent === undefined) {
        return yield* request(WS_METHODS.myWorkGet, input);
      }
      return yield* request(WS_METHODS.myWorkGet, { ...input, refresh: true }).pipe(
        // Invalidation interrupts the read; its replacement still owes the explicit refresh.
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (!Exit.hasInterrupts(exit) && pending.get(environmentId) === intent) {
              pending.delete(environmentId);
            }
          }),
        ),
      );
    }),
  });
  const get = (environmentId: EnvironmentId) => query({ environmentId, input: NO_INPUT });
  const factoryQuery = createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:my-work:factory",
    staleTimeMs: 0,
    idleTtlMs: 0,
    execute: (input: {
      readonly cursor: number;
      readonly sessionId: string;
      readonly focus: string;
      readonly pullRequest?: MyWorkPullRequestRef;
    }) =>
      request(WS_METHODS.reviewFactoryView, {
        cursor: input.cursor,
        ...(input.pullRequest ? { pullRequest: input.pullRequest } : {}),
        ...(input.focus ? { focus: input.focus } : {}),
      }),
  });
  const reviewQuery = createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:my-work:review",
    execute: (input: { readonly threadId: ThreadId; readonly revision: string }) =>
      request(WS_METHODS.myWorkGetReview, { threadId: input.threadId }),
  });

  return {
    get,
    /** Reads again, asking Jira and Bitbucket instead of the server's cache. */
    refresh(registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) {
      let pending = pendingRefreshes.get(registry);
      if (pending === undefined) {
        pending = new Map();
        pendingRefreshes.set(registry, pending);
      }
      pending.set(environmentId, Symbol());
      registry.refresh(get(environmentId));
    },
    /**
     * Where a review thread's review stands. `revision` is the thread's run state as the caller
     * sees it: a change reads the review again, so a finished run replaces a running one.
     */
    review: (environmentId: EnvironmentId, threadId: ThreadId, revision: string) =>
      reviewQuery({ environmentId, input: { threadId, revision } }),
    factory: (
      environmentId: EnvironmentId,
      cursor: number,
      sessionId: string,
      focus = "",
      pullRequest?: MyWorkPullRequestRef,
    ) =>
      factoryQuery({
        environmentId,
        input: { cursor, sessionId, focus, ...(pullRequest ? { pullRequest } : {}) },
      }),
    controlFactory: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:my-work:factory-command",
      tag: WS_METHODS.reviewFactoryCommand,
    }),
    revealFactory: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:my-work:factory-reveal",
      tag: WS_METHODS.reviewFactoryReveal,
    }),
    startReview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:my-work:start-review",
      tag: WS_METHODS.myWorkStartReview,
      concurrency: {
        mode: "singleFlight",
        key: ({ environmentId, input }) =>
          JSON.stringify([environmentId, myWorkPullRequestKey(input.pullRequest)]),
      },
    }),
  };
}
