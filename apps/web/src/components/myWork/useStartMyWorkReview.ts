import { RegistryContext } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { myWorkPullRequestKey } from "@t3tools/client-runtime/state/my-work";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type ModelSelection,
  type MyWorkPullRequestRef,
  MyWorkStartReviewError,
  type ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { useContext, useState } from "react";

import { toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { randomUUID } from "~/lib/utils";
import { myWorkEnvironment } from "~/state/myWork";
import { useAtomCommand } from "~/state/use-atom-command";

import { createReviewRequestIds } from "./myWork.logic";

const isStartReviewError = Schema.is(MyWorkStartReviewError);

/**
 * Starts a review thread for a pull request and stays on the page, where the review's result is
 * shown. One review per pull request at a time.
 */
export function useStartMyWorkReview(environmentId: EnvironmentId) {
  const registry = useContext(RegistryContext);
  const startReview = useAtomCommand(myWorkEnvironment.startReview, { reportFailure: false });
  const [requestIds] = useState(() => createReviewRequestIds(randomUUID));
  const [pendingKeys, setPendingKeys] = useState<ReadonlyArray<string>>([]);
  // The thread each start made, known here before its row reaches the thread list.
  const [startedThreadIds, setStartedThreadIds] = useState<ReadonlyMap<string, ThreadId>>(
    () => new Map(),
  );

  const start = async (
    { workspace, repo, number }: MyWorkPullRequestRef,
    modelSelection: ModelSelection,
  ) => {
    const pullRequest = { workspace, repo, number };
    const key = myWorkPullRequestKey(pullRequest);
    if (pendingKeys.includes(key)) return;
    const requestId = requestIds.for(key);
    setPendingKeys((keys) => [...keys, key]);
    const result = await startReview({
      environmentId,
      input: { requestId, pullRequest, modelSelection },
    });
    setPendingKeys((keys) => keys.filter((pending) => pending !== key));
    if (result._tag === "Success") {
      requestIds.started(key);
      const { threadId } = result.value;
      setStartedThreadIds((started) => new Map(started).set(key, threadId));
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    if (isStartReviewError(error) && error.reason === "not-in-queue") {
      myWorkEnvironment.refresh(registry, environmentId);
    }
    toastManager.add({
      type: "error",
      title: m(msg("Could not start the review")),
      description: errorDisplayMessage(error, m) ?? m(msg("The review did not start. Try again.")),
    });
  };

  return { pendingKeys, startedThreadIds, start };
}
