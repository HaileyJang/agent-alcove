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
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://github.com/pingdotgg/t3code">Upstream</a>
</p>

> [!NOTE]
> Agent Alcove is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). It is not affiliated with or endorsed by T3 Tools, Inc. T3 Code's downloads, installers and phone apps install T3 Code, not this fork. To get Agent Alcove, [build it from this repository](#install).

Agent Alcove runs the coding agents on your machine and gives them one interface, the same as T3 Code does. It adds a place for the agents a thread spawns, a way for Claude and Codex to agree on one answer, and pages for the work that waits on you.

## What the fork adds

- **Agent dock.** A spawned agent starts minimized. It shows as a chip above the parent thread's composer with its name and status, and a chip that needs your approval or answer comes first. See [Subagents](./docs/user/subagents.md).
- **Collaboration.** Claude and Codex work out one answer together. The agent you are talking to leads, starts a partner on the other provider, and replies once with the result and the partner's verdict. See [Collaboration](./docs/user/collaboration.md).
- **My work.** Your review requests and your assigned Jira work on one page. You can start a read-only agent review of a pull request from it. See [My work](./docs/user/my-work.md).
- **Catch-up.** One report of what happened while you were away: what needs you in Slack, the tickets that came in, and the pull requests merged and raised in your repositories. See [Catch-up](./docs/user/catch-up.md).
- **Review factory.** A service on the host that has Codex and Claude review the pull requests you are asked to review, with checklists that you write. It runs on macOS. See the [Review factory guide](./review-factory/README.md).

The dock needs nothing extra. Collaboration needs Claude and Codex both signed in. My work, Catch-up and the Review factory read Bitbucket Cloud and Jira through the [`twg` CLI](https://developer.atlassian.com/platform/teamwork-graph/twg-cli/getting-started/installation/), and Catch-up reads Slack through a gateway that you name. Each guide lists what to set up.

## What it keeps from T3 Code

Everything else is T3 Code. Agent Alcove drives the agents you are already signed in to: Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent. Each thread can work in its own git worktree, and you can review the diff, commit, push and open a pull request from the app.

## Install

There are no downloads, packages or app store listings for Agent Alcove. You build it from this repository.

The macOS build on Apple silicon is the one that has been built and used. The Linux and Windows build scripts come from T3 Code and have not been tried with this fork.

### 1. Get the tools

Install Git and [Vite+](https://viteplus.dev/guide/). Vite+ gives you the `vp` command and the Node version that this repository pins.

```sh
curl -fsSL https://vite.plus | bash
```

On Windows, in PowerShell:

```powershell
irm https://vite.plus/ps1 | iex
```

To build the desktop app on macOS you also need the Xcode Command Line Tools (`xcode-select --install`) and [Rust](https://rustup.rs/).

### 2. Get the code

```sh
git clone https://github.com/HaileyJang/agent-alcove.git
cd agent-alcove
vp i
```

### 3. Run it

To run the server and the web app from the checkout:

```sh
vp run dev
```

Open the pairing URL that the command prints. The bare address does not sign in a new browser. `vp run dev:desktop` runs the desktop app in development mode.

To build the desktop app on an Apple silicon Mac:

```sh
vp run dist:desktop:artifact --platform mac --target dir --arch arm64
```

The build writes `Agent Alcove.app` to `release/mac-arm64/`. Open it from there or move it to Applications. `vp run dist:desktop:dmg` makes a disk image instead.

- If the build stops at the Apple Speech helper, your Command Line Tools do not have the macOS 26 SDK. Put `T3CODE_DESKTOP_SKIP_APPLE_SPEECH=1` before the command. The app then reports Apple Speech as unavailable.
- The build is not signed with a developer certificate. The first time you open each new build, macOS asks for keychain access for "agent-alcove Safe Storage". Choose **Always Allow**. The window stays blank until you answer.

The [development runbook](./docs/operations/00_development.md) has the prerequisites for Linux and Windows builds.

### 4. Sign in to an agent

Agent Alcove needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`. [Provider setup](./docs/user/install.md#providers) has the steps for each agent.

### The `alcove` command

The desktop app's Settings can install the `alcove` command, which runs Agent Alcove's CLI from any terminal. It takes the same arguments as T3 Code's `t3` command, which the [CLI guide](./docs/user/cli.md) describes.

### Your data

Agent Alcove keeps its data in `~/.agent-alcove`. It does not share a folder with T3 Code, so you can keep T3 Code installed beside it. Set `AGENT_ALCOVE_HOME` to use a different folder.

### Updates

Agent Alcove does not update itself, because T3 Code's update feed would replace it with T3 Code. To update, pull this repository and build again.

## Known limits

- Only the macOS build on Apple silicon has been tried. Linux and Windows builds still use some of T3 Code's package names.
- There is no phone app and no hosted web app for this fork. T3 Code's phone apps and `app.t3.codes` belong to T3 Code and have not been tested with Agent Alcove.
- Some screens in the app, and most of the guides, still say "T3 Code" and `t3`.
- My work and Catch-up have no page in the mobile clients, and their text is in English in every language.

## Documentation

Guides for what the fork adds:

- [Collaboration](./docs/user/collaboration.md)
- [My work](./docs/user/my-work.md)
- [Catch-up](./docs/user/catch-up.md)
- [Subagents and the agent dock](./docs/user/subagents.md)
- [Review factory](./review-factory/README.md)

Guides from T3 Code that apply as they are:

- [Provider setup](./docs/user/install.md#providers)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)

[All docs](./docs/README.md) has the full list. Where a guide tells you to download or install T3 Code, follow [Install](#install) on this page instead.

## Contributing

This is a personal fork. Changes to T3 Code itself belong [upstream](https://github.com/pingdotgg/t3code). To build on Agent Alcove, fork it under your own name. The [development runbook](./docs/operations/00_development.md) covers the checks, and the [architecture overview](./docs/internals/01_architecture.md) explains how the code works.

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks

**T3 Code** and its wordmark, logos and application icons are trademarks of T3 Tools, Inc. The MIT license covers the source code only and gives no rights to them.

Agent Alcove uses its own name and icons. It is not an official version of T3 Code, and T3 Tools, Inc. does not endorse it. If you fork or redistribute Agent Alcove, the same rules apply to you: use your own branding and say clearly that your project is unofficial.

See [TRADEMARK.md](./TRADEMARK.md) for T3 Tools' trademark and branding policy.
