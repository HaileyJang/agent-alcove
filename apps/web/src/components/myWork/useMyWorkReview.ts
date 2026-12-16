import type {
  EnvironmentId,
  MyWorkPullRequestRef,
  MyWorkReview,
  ThreadId,
} from "@t3tools/contracts";
import { useState } from "react";

import { useQuietThreadShells } from "~/state/entities";
import { myWorkEnvironment } from "~/state/myWork";
import { useEnvironmentQueryData } from "~/state/query";

import {
  latestReviewThread,
  type MyWorkReviewView,
  resolveMyWorkReviewView,
  reviewThreadRevision,
} from "./myWork.logic";

/**
 * The review of a pull request as the detail pane shows it: the one just started here, else the
 * newest review thread among the listed threads. The thread list says when its run changes; the
 * server says what the review found.
 */
export function useMyWorkReview(input: {
  readonly environmentId: EnvironmentId;
  readonly pullRequest: MyWorkPullRequestRef | null;
  readonly starting: boolean;
  readonly startedThreadId: ThreadId | null;
}): {
  readonly view: MyWorkReviewView;
  readonly threadId: ThreadId | null;
  /** Why the thread's last run failed, when the thread list knows. */
  readonly failure: string | null;
} {
  const { environmentId, pullRequest, starting, startedThreadId } = input;
  const threads = useQuietThreadShells().filter((thread) => thread.environmentId === environmentId);
  const thread =
    threads.find((candidate) => candidate.id === startedThreadId) ??
    (pullRequest === null || startedThreadId !== null
      ? null
      : latestReviewThread(threads, pullRequest));
  const threadId = startedThreadId ?? thread?.id ?? null;
  const answer: MyWorkReview | null = useEnvironmentQueryData(
    threadId === null
      ? null
      : myWorkEnvironment.review(environmentId, threadId, reviewThreadRevision(thread)),
  );
  // A run that ends is read again; the last answer for the thread shows until the new one is in.
  const [last, setLast] = useState<{ threadId: ThreadId; review: MyWorkReview } | null>(null);
  if (answer !== null && threadId !== null && last?.review !== answer) {
    setLast({ threadId, review: answer });
  }
  const review = answer ?? (last !== null && last.threadId === threadId ? last.review : null);
  return {
    threadId,
    failure: thread?.runtime?.lastError ?? null,
    view: resolveMyWorkReviewView({
      // A thread started here is at work until its row arrives and says otherwise.
      starting: starting || (startedThreadId !== null && thread === null && review === null),
      thread,
      review,
    }),
  };
}
