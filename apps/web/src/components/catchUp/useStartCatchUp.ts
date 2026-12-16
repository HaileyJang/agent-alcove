import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ModelSelection, ThreadId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { useRef, useState } from "react";

import { toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { randomUUID } from "~/lib/utils";
import { catchUpEnvironment } from "~/state/catchUp";
import { useAtomCommand } from "~/state/use-atom-command";

import { createReviewRequestIds } from "../myWork/myWork.logic";
import {
  type CatchUpAttempt,
  type CatchUpWindow,
  isCatchUpStartRefused,
  resolveCatchUpAttempt,
} from "./catchUp.logic";

/**
 * Starts a catch-up and stays on the page, where its run is followed. The server answers once
 * the run exists and collects afterwards. One start at a time.
 */
export function useStartCatchUp(environmentId: EnvironmentId) {
  const startRun = useAtomCommand(catchUpEnvironment.start, { reportFailure: false });
  // A window keeps its request id until its run has started, so a retry after a lost reply
  // gets the run the first click made.
  const [requestIds] = useState(() => createReviewRequestIds(randomUUID));
  // The press the server has not answered for yet; see resolveCatchUpAttempt.
  const unconfirmed = useRef<CatchUpAttempt | null>(null);
  const [starting, setStarting] = useState(false);
  // Known here before the run has a thread in the thread list.
  const [startedThreadId, setStartedThreadId] = useState<ThreadId | null>(null);

  /**
   * Resolves to the run's thread, or null when no run started. `selection` names what was picked
   * and `clicked` the window it means at this press.
   */
  const start = async (
    selection: string,
    clicked: CatchUpWindow,
    modelSelection: ModelSelection,
  ): Promise<ThreadId | null> => {
    if (starting) return null;
    const attempt = resolveCatchUpAttempt({ unconfirmed: unconfirmed.current, selection, clicked });
    unconfirmed.current = attempt;
    const timeWindow = attempt.window;
    const key = `${timeWindow.from}:${timeWindow.to}`;
    setStarting(true);
    const result = await startRun({
      environmentId,
      input: {
        requestId: requestIds.for(key),
        from: new Date(timeWindow.from).toISOString(),
        to: new Date(timeWindow.to).toISOString(),
        modelSelection,
      },
    });
    setStarting(false);
    if (result._tag === "Success") {
      unconfirmed.current = null;
      requestIds.started(key);
      setStartedThreadId(result.value.threadId);
      return result.value.threadId;
    }
    if (isAtomCommandInterrupted(result)) return null;
    const failure = squashAtomCommandFailure(result);
    if (isCatchUpStartRefused(failure)) unconfirmed.current = null;
    toastManager.add({
      type: "error",
      title: m(msg("Could not start the catch-up")),
      description:
        errorDisplayMessage(failure, m) ?? m(msg("The catch-up did not start. Try again.")),
    });
    return null;
  };

  return { starting, startedThreadId, start };
}
