<p align="center">
  <img src="./.github/readme/agent-alcove-banner.svg" width="100%" alt="Agent Alcove. Every agent gets a nook. An unofficial fork of T3 Code." />
</p>

<h1 align="center">Agent Alcove</h1>

<p align="center">
  A dock for the agents you spawn, Claude and Codex working a problem out together,<br />
  and pages for your review queue and what you missed. Built on T3 Code.
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> ·
  <a href="./docs/user/collaboration.md">Collaboration</a> ·
  <a href="./docs/user/my-work.md">My work</a> ·
  <a href="./docs/user/catch-up.md">Catch-up</a> ·
  <a href="./review-factory/README.md">Review factory</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://github.com/pingdotgg/t3code">Upstream</a>
</p>

> [!NOTE]
> Agent Alcove is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). It is not affiliated with or endorsed by T3 Tools, Inc. T3 Code's downloads and phone apps install T3 Code. To get Agent Alcove, [build it from this repository](#install).

## What the fork adds

- **[Agent dock](./docs/user/subagents.md).** Spawned agents start minimized, as chips above the composer. The one that needs your answer comes first.
- **[Collaboration](./docs/user/collaboration.md).** Claude and Codex work out one answer together, and you get one reply with the partner's verdict.
- **[My work](./docs/user/my-work.md).** Your review requests and assigned Jira work on one page.
- **[Catch-up](./docs/user/catch-up.md).** One report of what happened in Slack and your repositories while you were away.
- **[Review factory](./review-factory/README.md).** A macOS service that has Codex and Claude review the pull requests you are asked to review, with [checklists that you write for your repositories](#add-review-guidance-for-your-repositories).

Collaboration needs Claude and Codex signed in. My work, Catch-up and the Review factory read Bitbucket Cloud and Jira through the [`twg` CLI](https://developer.atlassian.com/platform/teamwork-graph/twg-cli/getting-started/installation/), and Catch-up reads Slack through a gateway that you name.

Everything else is T3 Code: the same agents, git worktrees, diffs and pull requests.

## Install

There are no downloads. You build Agent Alcove from source. Only the macOS build on Apple silicon has been tried.

1. Install Git and [Vite+](https://viteplus.dev/guide/), which gives you `vp` and the Node version this repository pins.

   ```sh
   curl -fsSL https://vite.plus | bash
   # Windows PowerShell: irm https://vite.plus/ps1 | iex
   ```

2. Get the code.

   ```sh
   git clone https://github.com/HaileyJang/agent-alcove.git
   cd agent-alcove
   vp i
   ```

3. Run it from the checkout and open the pairing URL that it prints.

   ```sh
   vp run dev
   ```

   Or build the desktop app into `release/mac-arm64/Agent Alcove.app`. This needs the Xcode Command Line Tools (`xcode-select --install`) and [Rust](https://rustup.rs/).

   ```sh
   vp run dist:desktop:artifact --platform mac --target dir --arch arm64
   ```

4. Sign in to an agent: `claude auth login` for [Claude Code](https://claude.com/product/claude-code), or `codex login` for [Codex CLI](https://developers.openai.com/codex/cli). [Provider setup](./docs/user/install.md#providers) covers the others.

### Build and run notes

- If the build stops at the Apple Speech helper, your Command Line Tools lack the macOS 26 SDK. Put `T3CODE_DESKTOP_SKIP_APPLE_SPEECH=1` before the command.
- The first time you open each new build, macOS asks for keychain access for "agent-alcove Safe Storage". Choose **Always Allow**. The window stays blank until you answer.
- Settings in the desktop app can install the `alcove` command, which works like T3 Code's `t3` ([CLI guide](./docs/user/cli.md)).
- Your data is in `~/.agent-alcove`, apart from T3 Code's. Set `AGENT_ALCOVE_HOME` to use another folder.
- Nothing updates by itself, because T3 Code's update feed would install T3 Code. Pull and build again.

## Add review guidance for your repositories

The Review factory asks seven general questions about every pull request. To add what you know about a repository, write a checklist: a Markdown file in `~/.local/state/alcove-review-factory/checklists/` with a header that says which pull requests it covers.

```md
---
repos: acme/payments, acme/ledger
paths: services/billing/
---

Money amounts are integers in minor units. Question any change that converts an amount as a float.

A refund may never exceed what was captured. Look for the guard and for the test that fails without it.
```

`repos` takes `workspace/repository` names, or `*` for every repository. `paths` is optional and limits the checklist to pull requests that change a file under one of those prefixes. Turn the factory off and on to load it.

The [Review factory guide](./review-factory/README.md#add-review-guidance-for-your-repositories) has the steps, a command that checks your files, and what a change costs.

## Known limits

- Linux and Windows builds are untested and still use some of T3 Code's package names. The [development runbook](./docs/operations/00_development.md) lists what they need.
- The fork has no phone app and no hosted web app. T3 Code's have not been tested with it.
- Some screens and most [guides](./docs/README.md) still say "T3 Code" and `t3`. Where a guide tells you to install T3 Code, follow [Install](#install) instead.
- My work and Catch-up are in English only and are missing from the mobile clients.

## Contributing

This is a personal fork. Changes to T3 Code belong [upstream](https://github.com/pingdotgg/t3code). To build on Agent Alcove, fork it under your own name and start with the [development runbook](./docs/operations/00_development.md) and the [architecture overview](./docs/internals/01_architecture.md).

## License and trademarks

The source code is under the [MIT License](./LICENSE). The license does not cover the **T3 Code** name, wordmark, logos and icons, which are trademarks of T3 Tools, Inc.

Agent Alcove uses its own name and icons and is not an official version of T3 Code. If you fork or redistribute it, use your own branding and say clearly that your project is unofficial. See [TRADEMARK.md](./TRADEMARK.md).
