---
name: loom-plugin-authoring
description: >-
  Build, debug, test, and publish Loom plugins end to end: app, terminal, and icon themes,
  syntaxes, language packs, custom editors, HTML or TSX components sidebar panels, palette
  commands and shortcuts, and Node worker commands that react to workspace and agent events.
  Use when the user asks to make, change, fix, or ship a Loom plugin, to add a panel,
  command, theme, editor, or language to Loom, or works in a folder with an loom-plugin.json.
  Use `loom-cli` only to list, enable, or disable plugins that are already installed.
---

# Loom Plugin Authoring

This discovery stub loads the version-matched guide from the Loom executable used for this session.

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
LOOM skills get loom-plugin-authoring
```

Run `skills get` as shown, without `--json`: `--json` packs the guide into one escaped line.
If your tool cuts the middle out of the guide, read only the missing line range rather than
loading the whole guide again. Prefer `--json` for other commands. Use the selected
executable's `--help` for commands or flags the guide does not cover. A
`runtime_unavailable` error is usually transient while Loom is busy or restarting: wait a
few seconds and retry the command. Before retrying a command that changes something, check
whether it already took effect, and reuse any request ID the error names. `LOOM open` can
bring Loom's window to the front over the user's work, so never run it to retry a failed
command. Run it only when the user asks, or when Loom is really not running:
`LOOM status --json` reports `result.app.running: false` and no `result.app.restarting`, or every command, `LOOM status`
included, still cannot connect after about 30 seconds of retries. If a command fails with
`runtime_access_denied`, your sandbox blocked the connection: re-run it with escalated
permissions, and do not run `LOOM open` or restart Loom. If `skills get` is unknown, explain
that updating Loom restores the guide; use `--help` for read-only discovery and do not guess
unsupported commands.
