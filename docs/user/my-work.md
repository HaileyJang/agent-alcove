# My work

**My work** opens on **Pull requests**. Switch to **Tickets** for assigned Jira work or **Review factory** to manage private reviews.

## Before you start

- The lists come from the `twg` CLI on the environment's host, as the account that is signed in there. Install `twg` on the host and run `twg login`.
- Review requests are Bitbucket Cloud pull requests. Jira work is every open item assigned to that account.

## Turn it on

Open **My work** from the sidebar or the command palette and click **Turn on**. The same switch is in **Settings → Source control → My work**.

The lists are off by default. Everyone who can view the environment, including paired devices, can see the lists once enabled. The private review factory has its own access rules and runs independently of this setting.

## Read the lists

- **Pull requests** shows up to 20 open and draft pull requests. **Tickets** shows up to 25 work items, started work first. When a list is full the page says so.
- Select a row to see its details on the right, with a button that opens it in Bitbucket or Jira.
- The lists are kept for a minute. **Refresh** reads them again.
- If one source fails, the other list still shows, and the failed one keeps its last rows with the error above them.

## Hide pull requests with exclusion rules

Open **Settings → Source control → My work PR exclusions**. Enter one rule per line, then click outside the field to save. A match on any line hides the review request for everyone viewing My work on that environment.

```text
renovate
author:dependabot
title:weekly release
repo:acme/widgets
branch:automation/
```

Plain text matches part of the author's display name, title, repository (`workspace/repo`) or source branch. A prefix restricts the match to that field. Matching ignores case and treats punctuation literally.

Rules apply to the first 20 requests My work fetches. The count beside **Pull requests** shows the remaining requests. Click **Edit rules** beside the hidden count and remove a line to bring matching requests back. Rules leave Jira, Bitbucket, existing reviews and Catch-up unchanged.

## Start the review factory

Open **My work → Review factory** on the host desktop and click **Enable**. The [private host service](../../review-factory/README.md) checks your signed-in TWG, Codex and Claude CLIs and reports any setup problems. Fix the listed issue on the host and click **Enable** again. The factory starts with existing Bitbucket requests for your review and keeps checking while the window is closed. Drafts wait until ready. Exclusion rules hide rows in My work and do not prevent factory reviews.

Each worker sends a read-only snapshot to Codex and Claude for a joint review. This uses both accounts’ model allowances. The dashboard shows the coordinator, each worker’s PR and commit, and progress for each model. **Health** shows sync failures and daily usage. **Pause** stops new work while running reviews finish. **Disable** stops polling and active workers and keeps the factory off after restart. Saved reviews are available again when you enable it.

## Compare a recommendation with your review

Select a PR in **Pull requests** and open it in Bitbucket. When the review is ready, the factory’s joint decision and findings for the current revision appear with the PR. Codex and Claude first review on their own, then try to persuade each other with evidence on any point they left open or disagree on. **Needs human** means they still differed after three rounds, or a review failed. The report shows each open point with both answers. Only you submit the review. The factory never comments, approves, requests changes or merges on Bitbucket.

A notification opens the matching run and its report in **Review factory → History**. Earlier revisions stay in History and are marked stale. **Inbox** lists reports for open PRs. To remove PRs that were merged or declined after you opened it, select **Refresh**. Their reports stay in **History**. **Learning** shows verified differences, tested instructions and rollback controls.

The factory is private to authorized sessions. Other viewers can still use the shared lists. On older servers without factory support, **Run agent** starts a separate read-only review in a Scratch thread. My work is available on web and desktop.
