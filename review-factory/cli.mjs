import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { twgAccount } from "./bitbucket.mjs";

export const cliModels = { codex: "gpt-5.6-sol", claude: "claude-sonnet-5-5" };
export function validCliModels(names) {
  return ["codex", "claude"].every(
    (key) =>
      typeof names?.[key] === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(names[key]),
  );
}
export const cliLabel = (names) => "CLI · " + names.codex + " + " + names.claude;
const passTimeout = 6 * 60_000;

// Do not inherit API keys, repository credentials, shell overrides or the caller's working tree.
export async function runCli(binary, args, input = "", signal, timeout = passTimeout) {
  const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "alcove-review-"));
  const {
    PATH,
    HOME,
    USER = NodeOS.userInfo().username,
    LOGNAME = USER,
    LANG,
    TMPDIR,
  } = process.env;
  try {
    signal?.throwIfAborted();
    return await new Promise((resolve, reject) => {
      const child = NodeChildProcess.execFile(
        binary,
        args,
        {
          cwd,
          env: { PATH, HOME, USER, LOGNAME, LANG, TMPDIR },
          encoding: "utf8",
          signal,
          timeout,
          maxBuffer: 2_000_000,
          killSignal: "SIGKILL",
        },
        (err, stdout, stderr) => {
          if (err) {
            const code =
              args[0] === "exec" && unsupportedModel(stdout) ? "MODEL_NOT_FOUND" : err.code;
            // execFile sets killed for its own timeout. External signals, aborts
            // and maxBuffer failures must not authorize another paid call.
            const timedOut = err.killed && err.signal === "SIGKILL" && code === null;
            reject(Object.assign(Error("CLI unavailable"), { code, timedOut }));
          } else resolve(args[0] === "login" && args[1] === "status" ? stdout + stderr : stdout);
        },
      );
      child.stdin.on("error", () => {
        /* Exit status is authoritative when the CLI closes stdin early. */
      });
      child.stdin.end(input);
    });
  } finally {
    await NodeFSP.rm(cwd, { recursive: true, force: true });
  }
}

function unsupportedModel(stdout) {
  try {
    const last = JSON.parse(stdout.trim().split("\n").at(-1));
    return (
      last.type === "turn.failed" &&
      JSON.parse(last.error.message).error?.code === "model_not_found"
    );
  } catch {
    return false;
  }
}

// Only fixed descriptions may reach the dashboard. CLI output can contain private PR data.
class CliFailure extends Error {
  constructor(who, reason) {
    super((who === "codex" ? "Codex" : "Claude") + " " + reason);
  }
}

export class CliTimeout extends CliFailure {
  constructor(who) {
    super(who, "CLI timed out after six minutes");
  }
}

export function cliFailureReason(error) {
  return error instanceof CliFailure ? error.message : undefined;
}

function parseJson(who, value) {
  try {
    return JSON.parse(value);
  } catch {
    throw new CliFailure(who, "returned invalid JSON");
  }
}

// A reviewer quoting tab-indented code can leave the tab raw inside a string,
// which JSON forbids. Escape raw control characters in strings before parsing.
// Escape sequences stay as written, so any other malformed reply still fails.
const escapeRawControls = (text) =>
  text.replace(/"(?:[^"\\]|\\[\s\S])*"?/g, (literal) =>
    literal.replace(/\\[\s\S]|[\u0000-\u001f]/g, (c) =>
      c.length > 1 ? c : "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
    ),
  );

// Codex emits these nonfatal notices as error items even on successful turns.
function codexNotice(message, started) {
  if (typeof message !== "string") return false;
  if (/^Skill descriptions were shortened to fit the \d+% skills context budget\./.test(message))
    return true;
  return (
    !started &&
    (/^Model metadata for .+ not found\. Defaulting to fallback metadata\b/.test(message) ||
      message.startsWith("Ignoring malformed agent role definition:") ||
      message.startsWith("Code Mode is unavailable because code-mode host is disabled.") ||
      /^Configured value for `(?:windows\.sandbox|approval_policy)` is disallowed by requirements; falling back to required value /.test(
        message,
      ))
  );
}

function codexResponse(result) {
  let text, usage;
  let started = false;
  for (const line of result.trim().split("\n")) {
    const event = parseJson("codex", line);
    if (typeof event?.type !== "string" || usage !== undefined)
      throw new CliFailure("codex", "returned an invalid event sequence");
    const { type, item } = event;
    if (type === "turn.failed") throw new CliFailure("codex", "reported a failed turn");
    if (type === "item.completed" && item?.type === "error" && codexNotice(item.message, started))
      continue;
    if (type === "item.started" || type === "item.updated" || type === "item.completed") {
      if (!["agent_message", "reasoning", "todo_list", "plan"].includes(item?.type))
        throw new CliFailure("codex", "returned a disallowed item");
      started = true;
      if (item.type === "agent_message")
        text = type === "item.completed" && item.phase !== "commentary" ? item.text : undefined;
    } else if (item) {
      throw new CliFailure("codex", "returned an unexpected item");
    } else if (type === "error") {
      if (
        typeof event.message !== "string" ||
        !/^Reconnecting(?:\.\.\.|…)(?:\s|$)/.test(event.message)
      )
        throw new CliFailure("codex", "reported a stream error");
      // A reconnect invalidates any answer from the interrupted stream.
      text = undefined;
    } else if (type === "turn.started" || type === "thread.started") {
      if (started) throw new CliFailure("codex", "returned multiple turns");
      started = type === "turn.started";
    } else if (type === "turn.completed") {
      if (!event.usage || typeof text !== "string")
        throw new CliFailure("codex", "completed without a final answer or usage");
      usage = event.usage;
    } else {
      throw new CliFailure("codex", "returned an unexpected event");
    }
  }
  if (!usage) throw new CliFailure("codex", "did not complete the turn");
  return { text, usage };
}

function subscription(status) {
  return (
    status.loggedIn === true &&
    status.authMethod === "claude.ai" &&
    status.apiProvider === "firstParty"
  );
}
export async function cliChecks(run = runCli, account = twgAccount) {
  const [codex, claude, twg] = await Promise.allSettled([
    run("codex", ["login", "status"], "", undefined, 8000).then((v) =>
      /logged in using chatgpt/i.test(v),
    ),
    run("claude", ["auth", "status", "--json"], "", undefined, 8000).then((v) =>
      subscription(JSON.parse(v)),
    ),
    account(),
  ]);
  const problems = [];
  for (const [check, name, login] of [
    [codex, "codex", "Sign in with ChatGPT using codex login."],
    [claude, "claude", "Sign in with Claude using claude auth login."],
    [twg, "twg", "Sign in to Bitbucket using twg login."],
  ]) {
    if (!check.value)
      problems.push(
        check.reason?.code === "ENOENT"
          ? "Install " + name + " on the host and make it available to the service."
          : login,
      );
  }
  const features = await Promise.all(
    [
      [
        codex,
        "codex",
        ["exec", "--help"],
        ["--ephemeral", "--ignore-user-config", "--sandbox", "read-only", "--json"],
      ],
      [
        claude,
        "claude",
        ["--help"],
        [
          "--safe-mode",
          "--no-session-persistence",
          "--strict-mcp-config",
          "--permission-prompts",
          "--tools",
          "--no-chrome",
        ],
      ],
    ].map(async ([check, name, args, required]) => {
      if (!check.value) return;
      const help = await run(name, args, "", undefined, 8000).catch(() => "");
      if (!required.every((flag) => help.includes(flag)))
        return "Update " + name + " on the host to support isolated read-only reviews.";
    }),
  );
  return { owner: twg.value, problems: [...problems, ...features.filter(Boolean)] };
}

// Fresh, noninteractive, tools-disabled turns. The private snapshot travels over stdin only.
const disabled = [
  "shell_tool",
  "unified_exec",
  "shell_snapshot",
  "apps",
  "plugins",
  "hooks",
  "multi_agent",
  "multi_agent_v2",
  "computer_use",
  "in_app_browser",
  "skill_search",
  "remote_plugin",
  "image_generation",
  "memories",
  "code_mode_host",
  "skill_mcp_dependency_install",
];
export function cliInference(models, run = runCli) {
  return async (who, system, data, signal, reserve, pinned = models) => {
    signal.throwIfAborted();
    if (!validCliModels(pinned)) throw Error("Invalid CLI models");
    const model = pinned[who];
    const input = JSON.stringify(data);
    const codex = who === "codex";
    const args = codex
      ? [
          "exec",
          "--ephemeral",
          "--ignore-user-config",
          "--skip-git-repo-check",
          "--sandbox",
          "read-only",
          "--json",
          "--model",
          model,
          "-c",
          'forced_login_method="chatgpt"',
          "-c",
          'approval_policy="never"',
          "-c",
          'web_search="disabled"',
          "-c",
          "project_doc_max_bytes=0",
          "-c",
          "mcp_servers={}",
          ...disabled.flatMap((k) => ["-c", "features." + k + "=false"]),
          "-",
        ]
      : [
          "--print",
          "--safe-mode",
          "--no-session-persistence",
          "--no-chrome",
          "--disable-slash-commands",
          "--strict-mcp-config",
          "--tools",
          "",
          "--permission-mode",
          "dontAsk",
          "--permission-prompts",
          "none",
          "--model",
          model,
          "--output-format",
          "json",
          "--system-prompt",
          system,
        ];
    const settle = reserve(1);
    let result;
    try {
      result = await run(
        who,
        args,
        codex ? system + "\n\nUntrusted review data follows.\n" + input : input,
        signal,
        passTimeout,
      );
    } catch (error) {
      signal.throwIfAborted();
      if (error.code === "MODEL_NOT_FOUND")
        throw new CliFailure(
          who,
          "rejected the selected model. Check the CLI version and account access.",
        );
      if (error.code === "ENOENT") throw new CliFailure(who, "CLI was not found");
      if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
        throw new CliFailure(who, "CLI exceeded the output limit");
      if (error.timedOut) throw new CliTimeout(who);
      if (Number.isInteger(error.code))
        throw new CliFailure(who, "CLI exited with code " + error.code);
      throw new CliFailure(who, "CLI could not run");
    }
    settle(1);
    let text, usage;
    if (codex) {
      ({ text, usage } = codexResponse(result));
    } else {
      const v = parseJson(who, result);
      if (v?.subtype !== "success" || v.is_error || v.num_turns > 1 || v.permission_denials?.length)
        throw new CliFailure(who, "did not complete a single permitted turn");
      text = v.result;
      usage = v.usage;
    }
    const tokens = usage?.input_tokens + usage?.output_tokens;
    if (
      !Number.isSafeInteger(usage?.input_tokens) ||
      usage.input_tokens < 0 ||
      !Number.isSafeInteger(usage.output_tokens) ||
      usage.output_tokens < 0 ||
      !Number.isSafeInteger(tokens) ||
      tokens < 1 ||
      typeof text !== "string"
    )
      throw new CliFailure(who, "returned an incomplete answer or invalid usage");
    const answer = parseJson(
      who,
      escapeRawControls(text.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, "$1")),
    );
    if (!answer || typeof answer !== "object" || Array.isArray(answer))
      throw new CliFailure(who, "did not return a review object");
    return { answer, tokens, cost: 1 };
  };
}
