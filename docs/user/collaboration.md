# Collaboration

Collaboration has Claude and Codex work out one answer together. The agent you are talking to leads, starts a partner on the other provider, and replies once with the result and the partner's verdict.

## Turn it on

Click **Collaboration** in the composer, next to the model picker, and send your message. On a narrow composer it is in the **⋯** menu.

- It stays on for that thread until you turn it off.
- It needs a Claude or Codex model on the thread and the other provider enabled for the project. Otherwise the control says why.
- Slash commands such as `/compact` run as usual and start no partner. That goes for any message whose first word starts with a slash, so write "The /tmp folder is full", not "/tmp is full".

## What happens in a turn

1. The lead starts one partner. It appears in the [agent dock](./subagents.md#follow-and-manage-subagents), where you can open it and read the discussion.
2. The partner reads files and runs tests. Only the lead edits. Each partner reply ends with `VERDICT: APPROVED` or `VERDICT: CHANGES NEEDED`.
3. The lead answers the partner's points and goes back to the same partner, for up to four more rounds. If a round takes long, the lead's turn ends while it waits, and the partner's reply starts the next turn.
4. The lead's reply gives the result, the partner's final verdict with a link to the partner thread, what the partner changed, and how any disagreement was settled.

A message you send during a Collaboration turn steers that turn and starts no second partner. A Collaboration message sent during an ordinary turn waits in the queue for its own turn.

## Choose the partner models

**Settings → Threads → Collaboration** has a model and reasoning effort for the **Codex partner**, which joins when Claude leads, and for the **Claude partner**, which joins when Codex leads. A change applies to the next Collaboration turn that starts, including a queued one.

## Limits

- Only Claude and Codex pair. A thread on another provider has no partner.
- A partner never gets broader [permissions](./permission-modes.md) than the lead. A Codex partner of a lead in Full access runs in Auto.
- The round limit and the single partner are instructions to the lead and are not enforced. If the lead cannot start the partner, it answers alone and says so.
- The mobile apps have no Collaboration control. Their messages start ordinary turns.
