# Review factory

A macOS service that has Codex and Claude review the pull requests you are asked to review. A LaunchAgent starts it at login and restarts it on failure, so it runs without the desktop window. Sleep, logout and lost connectivity pause it, and it catches up afterwards. Use an account that stays signed in for reviews without gaps.

## Install

You need Node 24.2 or later and a signed-in [`twg` CLI](https://developer.atlassian.com/platform/teamwork-graph/twg-cli/getting-started/installation/). From the checkout on the host:

```sh
sh review-factory/install-macos.sh
launchctl print "gui/$(id -u)/local.agent-alcove.review-factory"
node --test review-factory/factory.test.mjs
```

The installer copies the runtime to `~/.local/state/alcove-review-factory/app`, writes a private `service.env` beside it, and leaves the factory off. Off means no account calls and no model spend.

## Turn it on

1. Install `twg`, Codex and Claude on the host, on the LaunchAgent search path set in `install-macos.sh`. Sign in with `twg login`, `codex login` (ChatGPT) and `claude auth login`. Use accounts that may send your private code to both providers.
2. Open **My work → Review factory** and click **Enable**. The panel names anything missing. The factory starts with your current review requests, stays on across logins, and keeps the `twg` account it first ran as.
3. Back up the store key from the login Keychain (service `alcove-review-factory`, account `STORE_KEY_HEX`). A database opens only with its original key.

**Disable** stops polling, cancels running reviews and saves `LIVE=no`. If setup fails at startup, the factory stays off until you fix what the panel shows.

Workers have no tools. Codex runs read-only and Claude with an empty tool list, each in a fresh temporary folder with the frozen snapshot on stdin. The factory itself uses only `twg` read commands.

A joint review takes six CLI calls, or up to twelve when the reviewers discuss open points. Failed calls count. The factory sets no daily limit, so your provider quotas and billing apply. **Health** shows today's calls in UTC.

### Who can use it

The desktop app on the host always can. A web or remote session needs its Alcove session ID in `OWNER_SESSIONS`, a JSON array in `service.env`, and then a service restart. Enter session IDs, never session tokens, and only for devices you control.

Agents, shared threads and guests get no factory tools. Anyone with shell access as the host account is trusted.

### Choose the models

**Review factory → Edit models** saves a model ID for each provider as `CODEX_MODEL` and `CLAUDE_MODEL` in `service.env`. The defaults are `gpt-5.6-sol` and `claude-sonnet-5-5`. New and queued reviews use the saved pair, a running review keeps its models, and **Rerun** reviews a PR again with the new pair.

Startup checks only sign-in and CLI flags, so a model your account cannot use fails at the first review. With more than one Codex or Claude installed, set `CODEX_BIN` or `CLAUDE_BIN` in `service.env` to an absolute path and restart the service.

## Add review guidance for your repositories

Every review gets the seven general questions in [SENIOR_REVIEW.md](./SENIOR_REVIEW.md). A checklist adds what you know about one repository: where to look first, the invariants, the mistakes that keep coming back. Reviewers get it after the general questions as advice. A checklist cannot block a PR by itself.

### 1. Write a checklist

Create a Markdown file in `~/.local/state/alcove-review-factory/checklists/`, for example `billing.md`. Start it with a header that says which pull requests it covers:

```md
---
repos: acme/payments, acme/ledger
paths: services/billing/, libs/money/
---

# Billing review notes

Money amounts are integers in minor units. Question any change that parses, rounds or converts an amount as a float.

- Every ledger posting needs an idempotency key, and a retry must not post twice.
- A refund may never exceed what was captured. Look for the guard and for the test that fails without it.
```

| Header line | What to enter                                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `repos`     | Required. Repositories as `workspace/repository`, separated by commas. `*` covers every repository. Case does not matter.                                                |
| `paths`     | Optional. Path prefixes from the repository root, separated by commas, with no leading slash. The checklist then covers only a PR that changes a file under one of them. |

Everything below the header is the checklist. [checklist.example.md](./checklist.example.md) is a complete file.

- Write one file for each area. A PR gets every checklist that covers it, in file name order.
- A prefix is compared as text, so end a folder name with `/`. `services/billing/` leaves out `services/billing-reports/`.
- The text goes to both providers with each review it covers. Write only what you may send them.

### 2. Check it

From the checkout, list what each file covers:

```sh
node --input-type=module -e '
import { readChecklists } from "./review-factory/pair.mjs";
for (const { name, repos, paths } of readChecklists(process.argv[1]))
  console.log(name, "covers", repos.join(", "), paths.length ? "under " + paths.join(", ") : "");
' ~/.local/state/alcove-review-factory/checklists
```

```text
billing.md covers acme/payments, acme/ledger under services/billing/, libs/money/
```

A file that cannot be used stops the command with the reason, such as `Checklist file billing.md: start it with a header between two --- lines.`

### 3. Load it

The factory reads the folder when it is enabled. Select **Disable** and then **Enable**, or restart the service. **Disable** cancels the running reviews.

If a file cannot be used, the factory stays off and the panel shows the same reason as the check. Fix the file and enable again.

### Cost and limits

- Checklists are part of the review rules. When you add, edit or remove one, active lessons are reverted and must pass evaluation again, and queued reviews start again. Make your edits together and load them once.
- The folder must be private to the host account (mode 700). The installer creates it that way.
- It holds up to 50 files of up to 16,000 characters each. File names use letters, digits, dots, dashes and underscores and end in `.md`. Other files are ignored.

### Give reviewers more of a repository to read

A review reads a snapshot: the diff, the file list, and up to eight more files that share 80,000 bytes. To always include files that the diff does not show, such as a caller or a contract, list their exact paths in `CONTEXT_PATHS` in `service.env` and restart the service:

```sh
CONTEXT_PATHS={"acme/payments":["api/openapi.yaml","services/billing/ledger.go"]}
```

These files must fit in full. A review cannot approve when one is missing, when the diff is binary or truncated, or when the diff statistics do not add up.

### Change the questions every review gets

The general questions are the seven table rows in [SENIOR_REVIEW.md](./SENIOR_REVIEW.md), one for each category. Edit the question text in the checkout and [upgrade](#pause-stop-and-upgrade). Keep the seven rows in their order, because lessons refer to them by position. This changes the rules too, at the cost described above.

## Exclude review requests

**Review factory → Edit rules** and **Settings → Source control → My work PR exclusions** edit the same rules, one per line. Plain text matches the author's display name, the title, `workspace/repository` or the source branch, ignoring case. A prefix narrows the rule: `author:`, `title:`, `repo:`, `branch:`, or `pr:workspace/tools#123` for one PR.

The service rereads the rules every 2.5 seconds, also while paused or with the app closed. A matching PR leaves My work, skips the queue and has its running review stopped. Calls already sent still count. Finished reports stay in **History**. Remove the rule and the PR is eligible again at the next Bitbucket check.

The rules are in `~/.agent-alcove/userdata/settings.json`. With another data folder, set `AGENT_ALCOVE_HOME` in `service.env` to the same absolute path. Reviews wait while the file is unreadable, malformed or gone.

## API mode (optional)

Set `MODE=api` to pay for each token through the providers' APIs. This mode calls OpenAI Responses and Anthropic Messages with tools disabled, and it is separate from your desktop subscriptions.

1. Sign in to `twg` as the reviewer. Set `BITBUCKET_ACCOUNT_ID` and `BITBUCKET_EMAIL` for that account, and create a Bitbucket Cloud API token that can only read the account, repositories and pull requests. Never give a model a repository token.
2. In Keychain Access, add generic passwords under service `alcove-review-factory` named `BITBUCKET_READ_TOKEN`, `CODEX_API_KEY`, `CLAUDE_API_KEY` and `STORE_KEY_HEX`. The store key is 32 random bytes as 64 hexadecimal characters. Keep secrets out of the plist, the checkout and `service.env`.
3. In `service.env`, set exact model IDs in `CODEX_MODEL` and `CLAUDE_MODEL`, each provider's input and output price in USD per million tokens, and daily UTC caps in `LIVE_USD`, `REPLAY_USD` and `SHADOW_USD`. Zero stops spending from that pool. Set limits on the provider side too.
4. Click **Enable**.

The service reserves an upper estimate before each call and charges the reported tokens. A call it could not confirm keeps its reservation.

## Pause, stop and upgrade

**Pause** stops polling and new reviews. Running reviews finish, or you can cancel a worker. **Freeze learning** stops evaluation and promotion.

To stop the service:

```sh
launchctl bootout "gui/$(id -u)/local.agent-alcove.review-factory"
```

To keep it off at later logins, also move the plist out of `~/Library/LaunchAgents`.

To upgrade, stop the service. Copy the seven runtime modules and `SENIOR_REVIEW.md` that the installer lists into the `app` folder, and copy `packages/shared/src/{myWorkExclusions,stripJsonExtensions}.ts` into `packages/shared/src/` under the factory home. Leave `service.env` and the database as they are, then start the service:

```sh
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/local.agent-alcove.review-factory.plist"
```

## Read the results

Reports stay for 90 days in the host's encrypted store. Open a PR in **My work** to see **Saved review**, or expand a review in **Review factory**. A report stays hidden when the access check for its PR fails. Select **Retry** to check again.

Reopening an unchanged PR costs no model calls. A new review starts when the source commit, the effective diff or the review context changes (title, description, branch names, context paths), or when you select **Rerun**. Only you submit a review.

### How a review is made

Both reviewers start from the same snapshot. The general questions and any checklist that covers the PR are advice, and a question alone never blocks a PR.

1. Codex and Claude each review on their own, and every claim is then challenged against the snapshot.
2. If that leaves a coverage gap, a disputed blocker or an undecided reviewer, they discuss those points for up to three rounds. Each must counter the other's newest evidence or concede.
3. Codex drafts the report and Claude confirms that exact text.

A gap closes only when both reviewers show that it cannot change the decision. Missing evidence keeps a gap open only if the reviewer names the defect it could hide. A blocker stays in the report only when both support it. The report lists each point still open with both final answers and leaves out gaps that both closed.

### Queue, Inbox and History

- **Queue** lists each PR once, by its newest run that was not cancelled. A finished **Needs human** review leaves it.
- **Inbox** lists each open PR once, by its newest report. A PR that is merged or declined while **Inbox** is open stays until you select **Refresh**.
- **History** keeps the reports of closed PRs and earlier revisions. A later revision marks older reports stale. A notification opens its report here.

### When a review needs a human

A review ends as **Needs human** when the reviewers still differ after the third round: one keeps a gap open, only one supports a blocker, or their decisions differ. Invalid evidence and failed model replies end the same way. The report keeps the valid votes and explains the failure.

Only a CLI timeout is retried automatically. A call may run for six minutes, and a review stops after three attempts or 25 minutes of worker time. Time spent paused does not count.

### Health

**Health** shows the last successful scans, queue delays, usage and coverage. The factory asks `twg` for your review requests and checks each one against Bitbucket Cloud. If a result still looks cut off after it asks for 1,000 results, **Health** shows an error.

A PR missing from a list does not prove that it is closed, because lost provider access hides private rows until access returns.

## Learning and evidence

The factory compares its prediction with each explicit decision by a trusted reviewer on the same revision, until the PR merges. `TRUSTED_REVIEWERS` in `service.env` names them: a JSON object that maps `workspace/repository` to arrays of human account IDs. You are always included. **Learning** in My work shows verified differences, tested instructions and rollback controls.

A later approval does not erase an earlier objection. Timestamps, a PR's current head, retractions, incomplete votes, bot comments and silent merges are not evidence, so some cases stay unscored for good.

For a verified mismatch, both reviewers diagnose the objection on their own. A missed defect counts only with a later fix and a test, and a false alarm only with an explicit rebuttal and an existing guard. When they agree, the lesson is one of the seven general questions plus an evidence requirement for the affected path. Model text and comments never become instructions.

### Evaluation cases

`cases.json` beside `service.env` (mode 0600) holds independently labeled examples. Keep it on encrypted storage that models cannot read. The `label` and `corpus` builders in [factory.test.mjs](./factory.test.mjs) are the format reference.

- A case names its `group`, `key`, `family`, exact `head`, `role`, `category`, `path`, `start`, `end`, `positive`, a verbatim `excerpt`, `verified: true` and independent `evidence`.
- A case from a real review has a corroborated `source`: `event`, `head`, `digest`, `corroborated: true`, and `fixedHead` when there is one. A historical example adds `historical: true` and a frozen `snapshot`, and is used for evaluation only.
- Other cases carry a `snapshot` without review discussion, later code or labels.
- A set needs a `fixed` case, two `safe` cases, a positive `variant` and at least ten independent `holdout` PRs, with three or more positive and three or more negative.

A lesson is released when both fresh paired comparisons improve held-out detection, add no errors or abstentions, and stay within 20% of the median time and estimated cost. Its first ten matching live reports also run the previous version as a shadow check. One confirmed new miss, two confirmed false alarms or a failed policy integrity check rolls it back. You can also revert it in My work.

## Storage and recovery

The store uses authenticated encryption. Snapshots and cached passes expire after 30 days and reports after 90. The service keeps seven daily encrypted backups.

To recover, stop the service and set aside the current database with its sidecar files. Restore a known-good backup into a new private folder with the same account and key, and check it offline before you resume. Never pair an older database with newer WAL files. A restored copy can repeat an alert, so freeze learning while you recover.

## Limits

- Before you trust the coverage numbers, run a live pilot with at least twenty independently verified reviews. If more than one in ten trusted decisions lack exact revision evidence, add a trusted event capture source.
- A local simulation says nothing about historical accuracy, pricing or uptime.
- The panel is in the web and desktop apps. The mobile apps have no My work.
