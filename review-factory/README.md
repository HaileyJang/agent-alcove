# Review factory on the Alcove host

The service is independent of the desktop window and the Alcove database. A per-user macOS LaunchAgent starts it at login and restarts it on failure. Machine sleep, logout and loss of connectivity pause work. Recovery resumes overlapping discovery windows and directly refreshes tracked PRs. Use a dedicated, always-on account if uninterrupted operation is required.

## Install and verify

Use Node 24.2 or later with built-in SQLite and a signed-in TWG CLI. Run these commands from the checkout on the host.

```sh
sh review-factory/install-macos.sh
launchctl print "gui/$(id -u)/local.agent-alcove.review-factory"
node --test review-factory/factory.test.mjs
```

Installation copies the runtime to `~/.local/state/alcove-review-factory/app`, creates a private `service.env` next to it and starts **disabled**. No account calls or model spend occur in this mode. My work shows the coordinator and idle worker slots when connected to the updated server. Opening the environment's ordinary My work lists is independent of enabling factory polling.

The host desktop bootstrap session is allowed. A web or remote session also needs its exact Alcove session ID in `OWNER_SESSIONS`, a JSON array in the private configuration. Use only devices you control. Remove a device and restart the service to withdraw that grant. Session IDs are identifiers, never paste session tokens. The server derives the session from the authenticated socket. Reading requires orchestration read permission and controls require orchestration operate permission. No factory tools are exported to agents, shared chat threads or guests. As with the rest of Alcove, anyone with shell access as the host account is trusted.

## Enable live operation

### Signed-in CLIs

1. Install TWG, Codex and Claude on the host. Make them available on the LaunchAgent search path in `install-macos.sh`. Sign in with `twg login`, `codex login` using ChatGPT and `claude auth login` using Claude. Use accounts authorized to send private snapshots to both providers.
2. Open **Review factory** from the host desktop sidebar or **My work → Review factory**, then click **Enable**. The owner sees any missing prerequisite in the panel. The service starts with current review requests and persists the setting for future logins. It pins the TWG account on first activation. A new store gets a random 32-byte encryption key in the login Keychain under service `alcove-review-factory`, account `STORE_KEY_HEX`. Keep a protected backup. An existing database requires its original key.
3. Check **Health** for today’s CLI calls in UTC. Reviews, replays and shadow checks have no daily factory limit. A joint review takes six calls when the reviewers agree after the challenges, and up to twelve when they must discuss open points. Failed invocations count too. Provider quotas and billing still apply. The coordinator ignores older `LIVE_CALLS`, `REPLAY_CALLS` and `SHADOW_CALLS` settings. After an upgrade, reviews waiting on the old cap can proceed as soon as polling resumes. Use **Pause** to hold the queue or **Freeze learning** to suspend evaluation.
4. **Disable** stops discovery, cancels active work and persists `LIVE=no`. The local socket stays available. Enabling again reconciles saved work against Bitbucket before resuming. If sign-in or setup fails at startup, resolve the displayed problem before enabling again.

The default `MODE=cli` uses TWG read commands only. The worker runs Codex in read-only mode and Claude with an empty tool list, each in a fresh temporary directory. The frozen snapshot is sent over stdin. The defaults are `gpt-5.6-sol` and `claude-sonnet-5-5`. Startup checks sign-in and CLI flags without spending model calls. The first inference checks actual model availability. CLI mode pins the Bitbucket PR diff by its digest and rejects inconsistent snapshots.

If the host has multiple CLI installations, set `CODEX_BIN` or `CLAUDE_BIN` to an absolute executable path in the private `service.env` and restart the coordinator. The sign-in checks and workers use the same executable. Empty paths use the LaunchAgent's search path. If the selected model is rejected, check the CLI version and account access. The factory keeps your selected model.

### Choose worker models

In CLI mode, open **Review factory → Edit models**. Select a suggestion for each provider or type the model ID your signed-in CLI supports, then click **Save models**. The owner can do this while the factory is off, paused or running. Saving updates `CODEX_MODEL` and `CLAUDE_MODEL` in the host’s private `service.env` and leaves polling unchanged. The first review checks whether the provider accepts the IDs.

New reviews and queued reviews that have yet to start use the saved pair. Reviews in progress keep their original models through retries and restarts. Changing the pair preserves completed decisions. Choose **Rerun** for a new review with the selected models.

### Optional API configuration

For separately priced API access set `MODE=api`. Existing installations with configured Codex rates keep API mode when `MODE` is absent.

1. Sign in to TWG as the reviewer. Set `BITBUCKET_ACCOUNT_ID` and `BITBUCKET_EMAIL` for the same account. Use a dedicated Bitbucket Cloud API token limited to reading the account, repositories and pull requests. Discovery uses the personal TWG reviewer query. The collector checks the account and individual reviewer list through GET requests. Never give a model a repository token.
2. Use macOS Keychain Access to create generic passwords with service name `alcove-review-factory`. The four account names are `BITBUCKET_READ_TOKEN`, `CODEX_API_KEY`, `CLAUDE_API_KEY` and `STORE_KEY_HEX`. The storage key is 32 cryptographically random bytes encoded as 64 hexadecimal characters. Keep a separate protected backup of this key. A supervisor may instead supply the four names prefixed with `ALCOVE_` through its private environment. Keep secrets out of the plist, checkout and configuration file.
3. Configure exact API model IDs in `CODEX_MODEL` and `CLAUDE_MODEL`. The returned model must match the configured identifier. The service uses tools-disabled OpenAI Responses and Anthropic Messages calls directly. This requires API access and authorization to send the frozen code to both providers. Desktop subscription sessions are separate. Set each provider's input and output USD prices per million tokens. Set daily UTC caps in `LIVE_USD`, `REPLAY_USD` and `SHADOW_USD`. Zero prevents charges in that pool. The service reserves an upper estimate before each call and charges reported tokens at the configured rates. An unconfirmed call keeps its reservation. Also set provider-side limits.
4. Click **Enable** to start polling with the configured budget.

### Shared configuration and service management

Optionally configure `TRUSTED_REVIEWERS` as a JSON object mapping workspace/repository to arrays of human account IDs. The operator is included by default. Use the same shape for `CONTEXT_PATHS` with exact source paths for callers and contracts. The snapshot includes the full bounded diff, file list and up to eight supplemental files sharing 80,000 bytes. Configured paths must fit in full. Changed Go files take priority over inferred test companions. Larger changed files can contribute labeled excerpts around diff hunks. A missing required file, binary diff, truncated change or inconsistent diff statistics prevents approval.

Both modes query TWG for your review requests and verify each assignment against Bitbucket Cloud. If a feed looks truncated, the collector expands the query from 250 to 500 and then 1,000 results. A still-incomplete feed shows an error in Health and keeps its last successful scan time. Changes to `OWNER_SESSIONS` require a service restart.

### Exclude review requests

Open **Review factory → Edit rules** or **Settings → Source control → My work PR exclusions** on the same machine. Both views use the same saved rules. Enter one per line, then click outside the field to save. Text matches anywhere, ignoring case, in the author display name, title, workspace/repository or source branch. Narrow a match with `author:renovate`, `title:dependency update`, `repo:workspace/tools` or `branch:deps/`. Use `pr:workspace/tools#123` for exactly one PR.

The coordinator checks the host settings every 2.5 seconds, including while paused and with the app closed. Matching PRs disappear from My work, skip the queue and stop active reviews. Calls already sent can still count. Expand **Excluded PRs** to see matches from the last verified scan. Completed reports remain in **History**. Remove the matching lines to restore eligibility on the next Bitbucket check. A paused restart shows the rule count and waits for **Resume** to verify access and list PRs again.

The default settings file is `~/.agent-alcove/userdata/settings.json`. If the host uses a custom data directory, set `AGENT_ALCOVE_HOME` in the private `service.env` to the same absolute home directory. Unreadable or malformed settings, or a previously seen file disappearing, hold reviews until fixed.

### Add your own checklists

Every review gets the general questions in [SENIOR_REVIEW.md](./SENIOR_REVIEW.md). To add guidance for your own repositories, put Markdown files in the `checklists` folder of the factory home, `~/.local/state/alcove-review-factory/checklists/`. Each file is one checklist and starts with a header:

```md
---
repos: acme/payments, acme/ledger
paths: services/billing/
---

Where to look first and which questions to ask, in Markdown.
```

- `repos` lists the repositories as `workspace/repository`, separated by commas. Use `*` for every repository.
- `paths` is optional. With it, the checklist applies only to a PR that changes a file under one of the listed path prefixes.

Reviewers of a PR that a checklist covers get its text as advisory prompts, after the general questions. [checklist.example.md](./checklist.example.md) is a complete example. A checklist is sent to both providers with each review it covers, so write only what you may send them.

The factory reads the folder each time it is enabled. After an edit, select **Disable** and then **Enable**, or restart the service. **Disable** cancels reviews in progress. A changed checklist counts as changed rules for every repository: active lessons are reverted and must pass evaluation again, and a queued review starts again.

The folder must be private to the host account (mode 700). A file can hold up to 16,000 characters and the folder up to 50 files. File names use letters, digits, dots, dashes and underscores, and end in `.md`. Other files are ignored. If a checklist cannot be used as written, the factory stays off and the panel names the file and the problem.

### Pause and upgrade

**Pause** suspends new dispatch and polling. In-flight live reviews can finish. Cancel an individual worker to stop it. **Freeze learning** suspends evaluation and promotion. To stop the service, use `launchctl bootout "gui/$(id -u)/local.agent-alcove.review-factory"`. To disable at future logins too, move the plist out of LaunchAgents. Keep the private state until you are ready to delete its history. For upgrades, stop it, copy the seven runtime modules and `SENIOR_REVIEW.md` listed in the installer into the private app folder and copy `packages/shared/src/{myWorkExclusions,stripJsonExtensions}.ts` to the matching `packages/shared/src/` directory under the factory home. Preserve the existing configuration and database, then run `launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/local.agent-alcove.review-factory.plist"`.

## Reading the results

Review factory keeps completed reports in the host’s encrypted SQLite store for 90 days, including across app and coordinator restarts. Open a PR in **My work** to see **Saved review**, the commit, the original completion time and the report. Expanding a review in **Review factory** shows its report too. Reading a report marks it as read. The coordinator rechecks the selected PR with Bitbucket when it needs fresh evidence, even while the rest of the inbox is still loading. A paused restart waits for **Resume**. A failed access check keeps the report hidden. Select **Retry** to check again.

Reopening an unchanged PR uses no Codex or Claude calls. A different source commit, effective diff or review context (title, description, branch names or configured context paths) starts a new review for eligible PRs. Select **Rerun** to request a fresh decision yourself. Earlier reports stay in **History**. Activity checks for human feedback continue independently.

Each reviewer starts with the same snapshot. The general questions and any checklist that covers the PR are advisory. The worker records the hash of the rules, checklists included. A question alone can never block a PR. A report needs independent passes, challenges, a Codex draft and Claude confirmation of the exact proposal. When the challenges leave a coverage gap, a disputed blocker or an undecided reviewer, the reviewers first discuss those points to persuade each other, for up to three rounds. In the first round each gives its answer to every point with evidence from the snapshot. In the later rounds they reply in turn: each must counter the other's newest evidence with evidence of its own, or concede the point. A gap closes only when both show that it cannot change the decision. Evidence being absent from the snapshot does not keep a gap open unless the reviewer names the defect it could hide. A disputed blocker stays in the report only when both support it. The report lists each point that is still open, and each disputed blocker, with both final answers. A gap that both reviewers closed is left out of the report and its summary. The private inbox survives disconnects. Alcove uses its notification preference for local desktop notifications while the client is running. A later revision marks older reports stale. Only you submit a review.

**Queue** lists each PR once, by its newest run that was not cancelled. **Inbox** lists each PR once, by its newest report. New reports appear at the bottom of the open **Inbox**. A rerun's report replaces the earlier one in the same position. Reading a report keeps it in place. **Inbox** opens with open PRs only. A PR that is merged or declined while **Inbox** is open keeps its row until you select **Refresh**. **Refresh** checks the open PRs in **Inbox** with Bitbucket, then removes the PRs that are merged or declined. Their reports stay in **History**. Completed **Needs human** reviews leave **Queue** and remain available in **Inbox** and **History**. Use **Rerun** to try the same revision again.

A review needs a human when the reviewers still differ after the third round: one keeps a gap open, only one supports a blocker, or their decisions differ. Invalid evidence and failed model replies also require human review. Only a CLI timeout triggers an automatic model retry. The factory reuses validated replies and stops after three attempts or 25 minutes of active worker time. After an upgrade that changes these rules, a queued review begun under earlier rules starts again. Each CLI call can run for up to six minutes. Pausing or waiting for access checks preserves the remaining worker time. The private report keeps valid votes and explains the failure. Rejected calls still count toward usage.

Check **Health** for the last successful feed scans, queue delays, usage and coverage. An absent PR in a list never proves closure. Missing provider access hides private rows. When access returns, the coordinator reconciles them. A full activity scan can be expensive in busy repositories. Provider limits or partial history leave the scan incomplete.

## Learning and evidence

Merge ends observation. The worker's original prediction is compared separately with each explicit trusted decision on the same revision. A later approval never erases an earlier objection. Mere timestamps, a PR's current head, duplicate revision occurrences, retractions, incomplete votes, bot comments and silent merges cannot authorize promotion. Bitbucket may omit the reviewed commit. These cases can remain unscored indefinitely. No approval click is required when an eligible candidate passes.

For verified mismatches the two reviewers independently diagnose the relevant inline objection. A missed defect requires a subsequent fix and a test. A false alarm requires an explicit rebuttal and an existing guard. Agreement selects one of seven bounded checklist questions and an evidence requirement for the affected path. No free-form model text or comment becomes an instruction. Other causes stay unscored. The historical casebook is research evidence, not a labeled evaluation suite.

The service watches a private, mode 0600 `cases.json` alongside `service.env`. Supply an array of independently labeled examples. Keep this file on encrypted storage, separate from model access. Use the `label` and `corpus` fixture builders in [factory.test.mjs](./factory.test.mjs) as an executable format reference. Synthetic fixtures are for software verification only.

- Every case needs `group`, `key` (repository UUID and PR number), `family` (related changes), exact `head`, `role`, `category`, `path`, inclusive `start` and `end`, `positive`, a verbatim `excerpt`, `verified: true` and an independent `evidence` explanation. Automated source groups are the full repository name followed by a colon and category. Categories are rollout, ownership, recovery, contract, verification, signal and cost.
- A separately corroborated `source` binds the provider event fingerprint, exact head and snapshot digest via `event`, `head`, `digest` and `corroborated: true`. Include `fixedHead` when applicable. Use only independent evidence identifying the reviewed commit. The original snapshot is read from the private store. For a verified historical example, include `historical: true` and a frozen `snapshot` with matching head and digest in the `source` record. This enters evaluation only and never creates a live prediction or alert.
- Other cases contain `snapshot` with the exact repository, head, base, branch, destination, original title, description, paths, diff and optional files. Never include review discussion or future code. Keep expected labels outside the snapshot. Include a `fixed` case for the fix, two `safe` cases, a positive `variant` and ten or more independent `holdout` PRs, at least three positive and three negative. Keep related PRs together and rotate held-out examples.
- A release requires both fresh paired comparisons to improve held-out detection, avoid new errors or abstentions, and stay within 20% of median time and estimated cost. The first ten matching live reports also run the previous version as a shadow check. A confirmed new miss, two confirmed false alarms, or failed policy integrity rolls back the release. Revert is also available in My work.

Private SQLite payloads use authenticated encryption. Snapshots and cached passes expire after 30 days and reports after 90 days. Seven daily encrypted local backups are retained. The external evaluation file has its own retention responsibility. For recovery, stop the service, preserve the current database and sidecars together, restore a known-good backup under a new private directory with the matching account and key, and verify it offline before resuming. Never combine an older database with newer WAL files. A restored copy can repeat an alert. Verify active instructions and freeze learning during recovery.

## Pilot limits

Run a live attribution pilot before trusting coverage statistics. Collect at least twenty independently verified reviews and inspect ambiguous decisions. If over one in ten trusted decisions lack exact revision evidence, add a trusted event capture source. A local simulation does not establish historical accuracy, pricing or uptime. The panel is part of the Alcove web and desktop renderer. The native mobile apps do not have My work.
