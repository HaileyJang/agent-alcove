import type { CatchUpRun, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useState } from "react";

import { catchUpEnvironment } from "~/state/catchUp";
import { useEnvironmentQuery } from "~/state/query";

import { reviewThreadRevision } from "../myWork/myWork.logic";
import type { CatchUpThread } from "./catchUp.logic";

/**
 * A catch-up's run as the page shows it. The thread list says when the agent's run changes and
 * the server says where the catch-up stands; while it collects, before it has a thread, the
 * query reads it again on a timer.
 */
export function useCatchUpRun(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  /** The run's thread, once the thread list holds it. */
  readonly thread: Pick<CatchUpThread, "latestRun"> | null;
}): {
  readonly run: CatchUpRun | null;
  readonly isPending: boolean;
  readonly error: string | null;
} {
  const { environmentId, threadId, thread } = input;
  const query = useEnvironmentQuery(
    threadId === null
      ? null
      : catchUpEnvironment.run(environmentId, threadId, reviewThreadRevision(thread)),
  );
  const answer = query.data;
  // A change in the thread's run reads the run again; the last answer shows until the new one is in.
  const [last, setLast] = useState<{ threadId: ThreadId; run: CatchUpRun } | null>(null);
  if (answer !== null && threadId !== null && last?.run !== answer) {
    setLast({ threadId, run: answer });
  }
  const run = answer ?? (last !== null && last.threadId === threadId ? last.run : null);
  return { run, isPending: query.isPending, error: query.error };
}
