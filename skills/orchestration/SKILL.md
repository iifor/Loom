---
name: orchestration
description: >-
  Run work in separate Loom worker agents and get their results back. Use when
  the user invokes /orchestration, asks for Loom workers or supervision
  (monitor, task DAGs, ask/reply, decision gates), or asks to split,
  parallelize or fan out code changes across agents, worktrees or branches;
  use Loom workers for those. Also use when the work needs a different agent
  (such as Codex from Claude) or its own Loom workspace: "Have Codex (or
  Claude) review this and report back" means a Loom worker of that agent.
  Also use when you are a dispatched worker (a prompt with Task and Dispatch
  IDs: ask, worker_done). Unless the user asks for Loom workers or a named
  agent, searches, reads and research in your workspace stay with your own
  subagents, even in parallel. Use `loom-cli` to hand work off
  with nothing expected back ("hand off", "handover", "give this to another
  agent", "another worktree"), and for terminal control, shell commands,
  worktree management, and reading or waiting on terminals.
---

# Loom Orchestration

This discovery stub loads the version-matched guide from the Loom executable used for this session.

Never substitute a non-Loom subagent tool when the user asked for Loom orchestration.

## Resolve the CLI for this session

Choose the executable once and reuse it for every later command:

- If the `LOOM_CLI_COMMAND` environment variable is set, use its value. Loom exports it
  in sessions it starts when it knows their executable, such as WSL terminals and agent
  chats.
- Otherwise, in a dev checkout whose session exposes `LOOM_DEV_REPO_ROOT`, use `loom-dev`.
- Otherwise, on Linux outside a Loom-managed terminal, use `loom-ide`.
- Otherwise, use `loom`.

Below, `LOOM` is a placeholder for the executable you resolved. Substitute it before
running anything; do not create a shell variable or run `LOOM` literally. This works the
same way in POSIX shells, PowerShell, and cmd.exe.

If the selected executable cannot run, report its exact error and stop. Do not fall through
to another executable, which could silently target a different Loom build. Exception: on
Windows, when `LOOM_CLI_COMMAND` or `LOOM_TERMINAL_HANDLE` is set (Loom supplied the
executable), a sandboxed shell that reports it as not recognized or access denied before
Loom itself runs cannot read Loom's install. Re-run that command, and later Loom commands,
with escalated permissions before giving up.

## Load the version-matched guide before running Loom commands

```text
LOOM skills get orchestration
```

That prints the compact, version-matched guide for the exact binary that will handle your
next commands. It covers the normal local coordinator loop and dispatched-worker
obligations. For a conditional action gate such as remote placement, uncertain release
recovery, or expanded DAG work, load only the reference that gate names with
`LOOM skills get orchestration --reference references/<file>.md`
(`--references` lists the names). If that binary rejects `--reference`, run
`LOOM skills get orchestration --full` and read the named bundled reference before acting.

Use the selected executable's `--help` for commands or flags the guide does not cover. A
`runtime_unavailable` error is usually transient while Loom is busy or restarting: wait a few
seconds and retry the command. Before retrying a command that changes something, check whether
it already took effect, and reuse any request ID the error names. `LOOM open` can bring Loom's
window to the front over the user's work, so never run it to retry a failed command. Run it only
when the user asks, or when Loom is really not running: `LOOM status --json` reports
`result.app.running: false` and no `result.app.restarting`, or every command, `LOOM status` included, still cannot connect
after about 30 seconds of retries. If a command fails with `runtime_access_denied`, your
sandbox blocked the connection: re-run it with escalated permissions, and do not run
`LOOM open` or restart Loom. If `skills get` is unknown,
explain that updating Loom restores the guide; use `--help` for read-only discovery and do not
guess unsupported commands.
