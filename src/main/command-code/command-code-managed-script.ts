import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import { LOOM_AGENT_HOOKS_DISABLED_ENV } from '../../shared/agent-hook-listener/transport/agent-hook-suppression-env'
import { buildPosixScrubSafeEnvRestoreLines } from '../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { buildWindowsAgentHookPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsHookEnvironmentGuardLines
} from '../agent-hooks/installation/scripts/hook-stdin-contract'

export type CommandCodeManagedScriptTarget = 'local' | 'posix'

export function buildCommandCodeManagedScript(
  target: CommandCodeManagedScriptTarget = 'local'
): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      `if "%${LOOM_AGENT_HOOKS_DISABLED_ENV}%"=="1" exit /b 0`,
      // The pane may still carry a port and token from before Loom restarted.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      'if "%LOOM_AGENT_HOOK_TOKEN%"=="" if not "%LOOM_AGENT_HOOK_PORT%"=="" call :sourceEndpointByPort',
      ...buildWindowsHookEnvironmentGuardLines(),
      buildWindowsAgentHookPostCommand('command-code'),
      'exit /b 0',
      ':sourceEndpointByPort',
      'if not defined APPDATA exit /b 0',
      // CALL reparses arguments, so pass paths through variables and read the port without a child cmd.
      'set "LOOM_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\loom-dev\\agent-hooks"',
      'call :scanEndpointDir',
      // Per-worktree profiles live one level down; FOR /R needs a literal root.
      'if not defined LOOM_AGENT_HOOK_TOKEN if exist "%APPDATA%\\loom-dev-wt" for /d %%D in ("%APPDATA%\\loom-dev-wt\\*") do (',
      '  set "LOOM_COMMAND_CODE_ENDPOINT_DIR=%%~fD\\agent-hooks"',
      '  call :scanEndpointDir',
      ')',
      'set "LOOM_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\loom\\agent-hooks"',
      'call :scanEndpointDir',
      'exit /b 0',
      ':scanEndpointDir',
      'if defined LOOM_AGENT_HOOK_TOKEN exit /b 0',
      'if exist "%LOOM_COMMAND_CODE_ENDPOINT_DIR%" for /r "%LOOM_COMMAND_CODE_ENDPOINT_DIR%" %%F in (endpoint.cmd) do if exist "%%~fF" (',
      '  set "LOOM_COMMAND_CODE_ENDPOINT_FILE=%%~fF"',
      // A candidate can be locked or disappear between enumeration and FOR /F.
      '  call :maybeSourceEndpoint 2>nul',
      ')',
      'exit /b 0',
      ':maybeSourceEndpoint',
      'if defined LOOM_AGENT_HOOK_TOKEN exit /b 0',
      'for /f "usebackq tokens=1,* delims==" %%K in ("%LOOM_COMMAND_CODE_ENDPOINT_FILE%") do if "%%K"=="set LOOM_AGENT_HOOK_PORT" if "%%L"=="%LOOM_AGENT_HOOK_PORT%" call "%%LOOM_COMMAND_CODE_ENDPOINT_FILE%%" 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    // Command Code strips TOKEN-named variables from hook env; pane identity survives.
    ...buildPosixScrubSafeEnvRestoreLines(),
    ...buildPosixHookPayloadCapture(),
    `if [ "\${${LOOM_AGENT_HOOKS_DISABLED_ENV}:-}" = 1 ]; then exit 0; fi`,
    ...buildPosixHookSpoolLines('command-code'),
    '__loom_read_ancestor_var() {',
    '  __loom_name="$1"',
    '  __loom_pid="${PPID:-}"',
    '  while [ -n "$__loom_pid" ] && [ "$__loom_pid" != "0" ] && [ "$__loom_pid" != "1" ]; do',
    '    __loom_env=""',
    '    if [ -r "/proc/$__loom_pid/environ" ]; then',
    '      __loom_env=$(tr "\\000" "\\n" < "/proc/$__loom_pid/environ" 2>/dev/null)',
    '    fi',
    '    if [ -z "$__loom_env" ]; then',
    '      __loom_env=$(ps eww -p "$__loom_pid" -o command= 2>/dev/null | tr " " "\\n")',
    '    fi',
    // A scrubbed hook may recover identity, but must never cross a background launch.
    `    if printf '%s\\n' "$__loom_env" | grep -qx '${LOOM_AGENT_HOOKS_DISABLED_ENV}=1'; then return 1; fi`,
    '    __loom_value=$(printf "%s\\n" "$__loom_env" | sed -n "s/^${__loom_name}=//p" | head -n 1)',
    '    if [ -n "$__loom_value" ]; then',
    '      printf "%s\\n" "$__loom_value"',
    '      return 0',
    '    fi',
    '    __loom_pid=$(ps -o ppid= -p "$__loom_pid" 2>/dev/null | tr -d " ")',
    '  done',
    '  return 1',
    '}',
    '__loom_fill_token_from_ancestor() {',
    '  __loom_value=$(__loom_read_ancestor_var LOOM_AGENT_HOOK_TOKEN) || return 0',
    '  [ -n "$__loom_value" ] && export "LOOM_AGENT_HOOK_TOKEN=$__loom_value"',
    '}',
    '__loom_endpoint_value() {',
    '  __loom_endpoint_name="$1"',
    '  __loom_endpoint_path="$2"',
    '  sed -n "s/^${__loom_endpoint_name}=//p" "$__loom_endpoint_path" 2>/dev/null | head -n 1',
    '}',
    '__loom_fill_from_endpoint_file() {',
    '  __loom_endpoint_path="$1"',
    '  [ -r "$__loom_endpoint_path" ] || return 0',
    '  __loom_endpoint_port=$(__loom_endpoint_value LOOM_AGENT_HOOK_PORT "$__loom_endpoint_path")',
    '  if [ -n "${LOOM_AGENT_HOOK_PORT:-}" ] && [ -n "$__loom_endpoint_port" ] && [ "$__loom_endpoint_port" != "$LOOM_AGENT_HOOK_PORT" ]; then',
    '    if [ "$__loom_endpoint_path" = "${LOOM_AGENT_HOOK_ENDPOINT:-}" ]; then LOOM_AGENT_HOOK_ENDPOINT=; fi',
    '    return 0',
    '  fi',
    '  for __loom_endpoint_name in LOOM_AGENT_HOOK_PORT LOOM_AGENT_HOOK_TOKEN LOOM_AGENT_HOOK_ENV LOOM_AGENT_HOOK_VERSION; do',
    '    eval "__loom_current=\\${$__loom_endpoint_name:-}"',
    '    [ -z "$__loom_current" ] || continue',
    '    __loom_endpoint_value=$(__loom_endpoint_value "$__loom_endpoint_name" "$__loom_endpoint_path")',
    '    [ -n "$__loom_endpoint_value" ] && export "$__loom_endpoint_name=$__loom_endpoint_value"',
    '  done',
    '}',
    'if [ -n "$LOOM_AGENT_HOOK_ENDPOINT" ] && [ -r "$LOOM_AGENT_HOOK_ENDPOINT" ]; then',
    '  __loom_fill_from_endpoint_file "$LOOM_AGENT_HOOK_ENDPOINT"',
    'fi',
    '# Recover stripped token metadata by matching the preserved loopback port.',
    'if [ -z "$LOOM_AGENT_HOOK_TOKEN" ] && [ -n "$LOOM_AGENT_HOOK_PORT" ]; then',
    '  for endpoint in \\',
    '    "$HOME/Library/Application Support/loom-dev/agent-hooks"/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/loom-dev/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/loom-dev/agent-hooks"/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/loom-dev/agent-hooks/endpoint.env" \\',
    '    "$HOME/Library/Application Support/loom-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/loom-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/loom/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/loom/agent-hooks/endpoint.env"; do',
    '    [ -r "$endpoint" ] || continue',
    '    endpoint_port=$(sed -n "s/^LOOM_AGENT_HOOK_PORT=//p" "$endpoint" | head -n 1)',
    '    if [ "$endpoint_port" = "$LOOM_AGENT_HOOK_PORT" ]; then',
    '      __loom_fill_from_endpoint_file "$endpoint"',
    '      LOOM_AGENT_HOOK_ENDPOINT="$endpoint"',
    '      break',
    '    fi',
    '  done',
    'fi',
    // Last resort for hosts without an endpoint file: read only the token from the parent TUI.
    'if [ -z "$LOOM_AGENT_HOOK_TOKEN" ] && [ -n "$LOOM_PANE_KEY" ] && [ -n "$LOOM_AGENT_HOOK_PORT" ]; then',
    '  LOOM_AGENT_HOOK_ENDPOINT=',
    '  __loom_fill_token_from_ancestor',
    'fi',
    'if [ -z "$LOOM_AGENT_HOOK_PORT" ] || [ -z "$LOOM_AGENT_HOOK_TOKEN" ] || [ -z "$LOOM_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    // Bound stalled posts and keep payloads and tokens off curl argv.
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/command-code',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${LOOM_PANE_KEY}',
        'tabId=${LOOM_TAB_ID}',
        'worktreeId=${LOOM_WORKTREE_ID}',
        'env=${LOOM_AGENT_HOOK_ENV}',
        'version=${LOOM_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || spool_hook_event'
    }),
    'exit 0',
    ''
  ].join('\n')
}
