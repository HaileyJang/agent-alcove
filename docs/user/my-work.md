# My work

**My work** lists the pull requests that wait for your review and your assigned Jira work. **Pull requests** opens first, **Tickets** has the Jira work, and **Review factory** manages private reviews.

## Turn it on

The lists come from the [`twg` CLI](https://developer.atlassian.com/platform/teamwork-graph/twg-cli/getting-started/installation/) on the environment's host, as the account signed in there. Install `twg` on the host and run `twg login`. Review requests are Bitbucket Cloud pull requests, and tickets are every open Jira item assigned to that account.

Open **My work** from the sidebar or the command palette and click **Turn on**. The same switch is in **Settings → Source control → My work**. The lists are off by default, because everyone who can view the environment, including paired devices, can see them once they are on.

## Read the lists

- **Pull requests** shows up to 20 open and draft pull requests. **Tickets** shows up to 25 work items, started work first.
- Select a row for its details and a button that opens it in Bitbucket or Jira.
- The lists are kept for a minute. **Refresh** reads them again.
- If one source fails, the other list still shows, and the failed one keeps its last rows under the error.

## Hide pull requests with exclusion rules

In **Settings → Source control → My work PR exclusions**, enter one rule per line and click outside the field to save.

```text
renovate
author:dependabot
title:weekly release
repo:acme/widgets
branch:automation/
```

Plain text matches part of the author's display name, the title, the repository (`workspace/repo`) or the source branch, ignoring case. A prefix limits the match to that field. Punctuation is matched as written.

A matching request is hidden for everyone who views My work on that environment, and the Review factory skips it. Jira, Bitbucket, Catch-up and saved reviews are not affected. Rules apply to the first 20 requests that My work fetches. To bring requests back, click **Edit rules** beside the hidden count and remove a line.

## Use the Review factory

The [Review factory](../../review-factory/README.md) is a service on the host that has Codex and Claude review each request for your review, also while the window is closed. Open **My work → Review factory** on the host desktop and click **Enable**. The panel names any setup problem. Each review sends a read-only snapshot to both providers and uses both accounts' model allowances. Drafts wait until they are ready.

When a review is ready, its joint decision and findings appear with the PR in **Pull requests**, so you can compare them with your own review. **Needs human** means the reviewers still differed after three rounds, or the review failed.

Only you submit the review. The factory never comments, approves, requests changes or merges on Bitbucket.

To give reviewers guidance for one of your repositories, [write a checklist](../../review-factory/README.md#add-review-guidance-for-your-repositories).

## Limits

- The factory is private to authorized sessions. Other viewers still see the shared lists.
- On a server without factory support, **Run agent** starts a separate read-only review in a Scratch thread.
- My work is on web and desktop only.
