# Catch-up

**Catch-up** writes one report of what happened while you were away: what needs you in Slack, the tickets that came in, the highlights of each channel, and the pull requests merged and raised in your repositories. Every item links back to its thread, pull request or ticket.

## Before you start

- **Slack** is read by the server on the environment's host, through a Slack gateway that you name in the host's login shell: its https address in `INTEGRATIONS_SERVICE_MCP_URL` and the credential for it in `INTEGRATIONS_SERVICE_MCP_AUTH_HEADER`. If the gateway asks for a site ID, export it in `CC_SLACK_CLOUD_ID`. The server reads these variables when a catch-up starts, keeps the credential in memory for the run, and sends it only to that address.
- **Pull requests** come from the `twg` CLI on the host, as the account that is signed in there. Install `twg` on the host and run `twg login`. Repositories are Bitbucket Cloud ones.
- The report is written by **Claude or Codex**, on the model a new thread would use.

## Turn it on and say what to read

Open **Catch up** from the sidebar or the command palette and click **Turn on**, then open **Settings → Source control → Catch-up**.

Catch-up is off until you turn it on, because the report is made from the host account's Slack and pull requests: everyone who can view the environment, including paired devices, can read it. Nothing is read while it is off.

| Setting                    | What to enter                                                                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time zone                  | An IANA zone such as `America/New_York`. The presets and every time in the report use it.                                                                                                                     |
| Slack workspace address    | Where a thread link should open, such as `https://yourcompany.slack.com`. Only the host part: no path.                                                                                                        |
| Your Slack member ID       | The id from your Slack profile (it starts with `U` or `W`). A message that names it goes under **Needs you**.                                                                                                 |
| Aliases                    | Group handles you answer to, such as `!oncall`, one per line. A message that names one counts as naming you.                                                                                                  |
| Slack channels             | One per line: the channel id, its name, and after a `\|` what to look for there. Example: `C0123456789 team-help \| tickets: requester, issue, status`. The note steers that channel's section of the report. |
| Ignored Slack authors      | Display names, one per line, whose messages are left out, such as a noisy bot.                                                                                                                                |
| Bitbucket repositories     | `workspace/repository`, one per line.                                                                                                                                                                         |
| Pull request exclude words | Words, one per line. A pull request whose title, author or source branch contains one is left out, and the report lists its number.                                                                           |
| Ticket prefix              | A prefix such as `HELP`. A ticket key that starts with it gets a link. Leave it empty when you have no tickets to link.                                                                                       |
| Ticket address             | An `https` address with `{key}` where the ticket key goes.                                                                                                                                                    |

A field saves when you leave it. A value that cannot be used stays unsaved, with the reason under the field.

A channel's id is at the end of its link: **Copy link** on the channel in Slack gives `…/archives/C0123456789`.

## Choose how much detail to include

Choose **Report verbosity** in **Settings → Source control → Catch-up**. The choice applies to future reports on this environment. Reports already started or saved in History stay as they are.

- **Brief** is the default. It asks for one short line per action, ticket and pull request, with links. Channel summaries skip items already covered elsewhere.
- **Standard** keeps the original report format.
- **Detailed** adds context about decisions, blockers and next steps when the sources provide it.

All three levels read the same sources and flag any gaps in coverage.

## Make a catch-up

1. Pick what to cover:
   - **Since last catch-up** starts where your newest complete catch-up ended.
   - **Last night** starts at 5 PM the day before.
   - **Weekend** starts at 5 PM last Friday.
   - **Custom** takes any start and end. Use it when you were away for several days. One catch-up covers at most 14 days.
2. Click **Generate**. The button reads **Collecting…** while the server reads Slack and the pull requests, then **Agent running…** while the report is written. You can leave the page; the run goes on.

Collecting takes about a minute for a day of four busy channels. Catch-ups collect one at a time, so a second one waits for the first.

## Read the report

The report has the same sections every time, each with its number of items:

- **Needs you**: messages that name you or one of your group handles, things asked of you, and questions nobody answered.
- **Tickets**: every ticket that a thread with new messages names, with requester, issue, status and who handled it.
- **One section for each channel**, following the note you gave that channel.
- **Pull requests merged** and **Pull requests raised**, with author, time, approvers, and whether you are a reviewer. The numbers left out by your exclude list are under the merged table.

The outline on the left jumps to a section. A link in the report opens the Slack thread, the pull request or the ticket it is about.

When something could not be read, the page says what above the report, the catch-up is marked **Partial**, and the report ends with **Not covered**. A catch-up with anything skipped does not count as complete. A quieter note in the same place tells you what was shortened to fit.

A catch-up whose agent ends without writing the report, or leaves one of its sections out, shows as failed with whatever the agent wrote under it, and counts for nothing. Generate it again.

The page opens on the catch-up you made last. **History** lists the last ten, newest first, each named by the window it covered. Catch-up threads stay out of the sidebar, even while the agent is working. Choose **Open thread** on a report to read the conversation or ask follow-up questions.

## Where "since last catch-up" starts

It starts at the end of the newest catch-up that finished and skipped nothing. A catch-up that failed, was cut off, or could not read part of its sources never moves that point, so what it missed is covered again next time. The point never moves backwards, and it moves whether or not the page was open when the catch-up finished.

A custom window that ends later than that point moves it too, so the next **Since last catch-up** starts after your custom window, not before it.

## How a catch-up runs

- The server collects, without a model. For each channel it reads the messages written in the window and every thread that got a reply in it, however old the thread is. For each repository it reads the pull requests merged in the window and those raised in it that are still open, with their approvers.
- A merged pull request counts by the time it merged, read from its activity. When that cannot be read, the pull request is not listed and the page says so. A pull request named in Slack that is in neither list is looked up and reported as it stands now.
- The material goes into the folder of a new thread in Scratch named `Catch-up <start of the window>`, and the agent writes the report from those files.
- The thread is **read-only**. The agent has no Slack, Bitbucket or Jira tool, and its process is started without the Slack credential: it reads the files and nothing else. That holds for every later message in the thread too.
- The agent links by id, and the page turns an id into a link only when the server built that address itself from your settings: your Slack workspace, `bitbucket.org`, or your ticket address. Any other link or image in the report shows as plain text.

## Limits

- Catch-ups run on Claude or Codex. With another provider as your default model, **Generate** tells you to pick one of the two.
- Slack is read through that gateway only. Without `INTEGRATIONS_SERVICE_MCP_URL` and `INTEGRATIONS_SERVICE_MCP_AUTH_HEADER` in the host's login shell, a catch-up with Slack channels fails and says which one is missing.
- At most 400 threads are read for each channel and 50 merged and 50 raised pull requests for each repository. Beyond that the report says what was left out.
- A long window holds more than a model can read at once. When the material is too large, long messages are shortened, and a note above the report says how many; their threads are still linked, so the catch-up still counts as complete. Threads are left out only when even the shortest form does not fit. The page then names how many, and the catch-up does not count as complete: cover the window in two shorter ones.
- A catch-up that was collecting when the server restarted shows as cut off. Generate it again.
- Catch-up has no schedule and no page in the mobile app yet.
