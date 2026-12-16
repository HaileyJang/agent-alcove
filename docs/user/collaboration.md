# Collaboration

Collaboration has Claude and Codex work out one answer together. The agent you are talking to leads. It starts a partner on the other provider, the two discuss the work over several rounds, and the lead replies once with the result and the partner's verdict.

## Turn it on

Click **Collaboration** in the composer, next to the model picker, then send your message. On a narrow composer the control is in the **⋯** menu.

- The control stays on for that thread until you turn it off. Each message you send while it is on starts a Collaboration turn.
- It is available when the thread's model is a Claude or a Codex model and the other provider is enabled for the project. Otherwise the control says why.
- Slash commands such as `/compact` or `/review` run as usual and start no partner. Any message whose first word starts with a slash counts as one, so write "The /tmp folder is full" rather than "/tmp is full".

## What happens in a turn

1. The lead starts one partner. It appears in the [agent dock](./subagents.md#follow-and-manage-subagents) like any other spawned agent, so you can open it and read the discussion.
2. The partner reads files and runs tests, but the lead is the one that edits. Each partner reply ends with `VERDICT: APPROVED` or `VERDICT: CHANGES NEEDED`.
3. The lead answers the partner's points and goes back to the same partner, for up to four rounds after the first exchange. When a partner round takes long, the lead's turn ends while it waits, and the partner's reply starts the next turn of the same pairing.
4. The lead's reply ends with the result, the partner's final verdict and a link to the partner thread, what the partner changed, and how any disagreement was settled. If the partner did not approve, the reply says so.

## While a Collaboration turn is running

- A message you send steers the running turn as usual, so you can correct the pair mid-way. With Collaboration still on, that message joins the running turn; it does not start a second partner.
- If the running turn is an ordinary one, a Collaboration message waits in the queue and starts its own turn afterwards.

## Choose the partner models

**Settings → Threads → Collaboration** has one row per partner:

- **Codex partner**: the Codex model and reasoning effort that joins when Claude leads.
- **Claude partner**: the Claude model and effort that joins when Codex leads.

A change applies to the next Collaboration turn that starts, including a message that is already queued.

## Limits

- Collaboration pairs Claude with Codex only. A thread on another provider has no partner.
- A partner never gets broader [permissions](./permission-modes.md) than the lead. A Codex partner of a lead in Full access runs in Auto.
- The round limit and the single partner are instructions to the lead, not a hard stop. If the lead cannot start the partner, it answers alone and says that Collaboration did not run.
- The mobile apps have no Collaboration control yet. Their messages start ordinary turns.
