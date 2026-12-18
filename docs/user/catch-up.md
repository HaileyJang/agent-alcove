# Catch-up

**Catch-up** writes one report of what happened while you were away: what needs you in Slack, the tickets that came in, the highlights of each channel, and the pull requests merged and raised in your repositories. Every item links to its thread, pull request or ticket.

## Before you start

- Slack is read through a gateway that you name in the login shell of the environment's host: its https address in `INTEGRATIONS_SERVICE_MCP_URL` and its credential in `INTEGRATIONS_SERVICE_MCP_AUTH_HEADER`. If the gateway needs a site ID, export `CC_SLACK_CLOUD_ID` too. The server reads them when a catch-up starts and sends the credential only to that address.
- Pull requests come from the `twg` CLI on the host, as the account signed in there (`twg login`). Repositories are Bitbucket Cloud ones.
- Claude or Codex writes the report, on the model a new thread would use.

## Turn it on and say what to read

Open **Catch up** from the sidebar or the command palette, click **Turn on**, and fill in **Settings → Source control → Catch-up**.

Nothing is read while Catch-up is off. Once it is on, everyone who can view the environment, including paired devices, can read the reports, which are made from the host account's Slack and pull requests.

| Setting                    | What to enter                                                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time zone                  | An IANA zone such as `America/New_York`. The presets and the times in the report use it.                                                          |
| Slack workspace address    | Where a thread link opens, such as `https://yourcompany.slack.com`. The host only, with no path.                                                  |
| Your Slack member ID       | The ID from your Slack profile. It starts with `U` or `W`. A message that names it goes under **Needs you**.                                      |
| Aliases                    | Group handles you answer to, such as `!oncall`, one per line.                                                                                     |
| Slack channels             | One per line: the channel ID, its name, and after a `\|` what to look for. Example: `C0123456789 team-help \| tickets: requester, issue, status`. |
| Ignored Slack authors      | Display names to leave out, one per line, such as a noisy bot.                                                                                    |
| Bitbucket repositories     | `workspace/repository`, one per line.                                                                                                             |
| Pull request exclude words | One per line. A pull request whose title, author or source branch contains one is left out, and the report lists its number.                      |
| Ticket prefix              | A prefix such as `HELP`. A ticket key that starts with it gets a link.                                                                            |
| Ticket address             | An `https` address with `{key}` where the ticket key goes.                                                                                        |

A field saves when you leave it. A value that cannot be used stays unsaved, with the reason under the field. A channel's ID is at the end of its link: **Copy link** in Slack gives `…/archives/C0123456789`.

**Report verbosity** sets the detail of future reports. **Brief**, the default, has one short line for each action, ticket and pull request. **Standard** is the regular format, and **Detailed** adds decisions, blockers and next steps. All three read the same sources.

## Make a catch-up

Pick a window and click **Generate**:

- **Since last catch-up** starts where your newest complete catch-up ended.
- **Last night** starts at 5 PM the day before.
- **Weekend** starts at 5 PM last Friday.
- **Custom** takes any start and end, up to 14 days.

The server collects first, which takes about a minute for a day of four busy channels. Then the agent writes the report. You can leave the page. Catch-ups collect one at a time.

## Read the report

The report always has these sections, each with its number of items:

- **Needs you**: messages that name you or one of your handles, things asked of you, and questions nobody answered.
- **Tickets**: every ticket named in a thread with new messages, with requester, issue, status and who handled it.
- One section for each channel, following the note you gave it.
- **Pull requests merged** and **Pull requests raised**, with author, time, approvers and whether you are a reviewer.

If something could not be read, the page says what, marks the catch-up **Partial**, and the report ends with **Not covered**. A Partial catch-up does not count as complete.

If the agent writes no report or leaves a section out, the catch-up shows as failed and counts for nothing. Generate it again.

**History** lists the last ten catch-ups. **Open thread** on a report shows the conversation and lets you ask follow-up questions. Catch-up threads stay out of the sidebar.

## Where "since last catch-up" starts

It starts at the end of the newest catch-up that finished and skipped nothing. A failed, cut off or Partial catch-up does not move that point, so the next one covers what it missed. A custom window that ends later moves the point forward. It never moves backwards.

## How a catch-up runs

- The server collects without a model. For each channel it reads the messages written in the window and every thread that got a reply in it, however old. For each repository it reads the pull requests merged in the window and those raised in it that are still open.
- A merged pull request counts by its merge time. If that cannot be read, the pull request is not listed and the page says so. A pull request named in Slack that is in neither list is looked up and reported as it is now.
- The agent works in a read-only Scratch thread named `Catch-up <start of the window>`, from files that the server wrote. It has no Slack, Bitbucket or Jira tool and never gets the Slack credential.
- The page makes an ID in the report a link only when the server built the address from your settings: your Slack workspace, `bitbucket.org` or your ticket address. Any other link or image shows as plain text.

## Limits

- Catch-ups run on Claude or Codex. With another provider as your default model, **Generate** tells you to pick one of the two.
- Without the two gateway variables in the host's login shell, a catch-up with Slack channels fails and names the missing one.
- At most 400 threads are read for each channel, and 50 merged and 50 raised pull requests for each repository. The report says what was left out.
- When a window is too large for a model, long messages are shortened and the catch-up still counts as complete. If whole threads must be left out, it does not. Cover the window in two shorter catch-ups.
- A catch-up that was collecting when the server restarted shows as cut off. Generate it again.
- Catch-up has no schedule and no page in the mobile app.
