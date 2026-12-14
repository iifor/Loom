import {
  WINDOWS_CLAUDE_BACKGROUND_JOB_GUARD,
  buildPosixClaudeBackgroundJobGuardLines
} from '../../agent-hooks/installation/scripts/claude-background-job-guard'
import { buildPosixFormHookPostCommand } from '../../agent-hooks/installation/scripts/hook-post-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  WINDOWS_HOOK_STDIN_READER
} from '../../agent-hooks/installation/scripts/hook-stdin-contract'
import {
  CLAUDE_STATUSLINE_MIN_POST_INTERVAL_SECONDS,
  CLAUDE_STATUSLINE_PATHNAME
} from '../../../shared/agent-usage/rate-limits/claude-statusline-rate-limits'
import { wrapWindowsDirectCmdHookCommand } from '../../agent-hooks/installation/commands/windows-direct-cmd-hook-command'
import { getManagedCommand } from './hook-settings'

const STATUSLINE_CLEANUP_LABEL = 'loom_statusline_cleanup'
const STATUSLINE_PROBE_LABEL = 'loom_statusline_probe'

// PowerShell needs a bare safe path; unsafe paths keep runtime HOME to avoid per-tick PowerShell spawns.
export function getManagedStatusLineCommand(scriptPath: string): string {
  return (
    (process.platform === 'win32' ? wrapWindowsDirectCmdHookCommand(scriptPath) : null) ??
    getManagedCommand(scriptPath)
  )
}

// Forward live usage without OAuth polling; emit no stdout to preserve the terminal statusline.
export function getManagedStatusLineScript(target: 'local' | 'posix' = 'local'): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      WINDOWS_CLAUDE_BACKGROUND_JOB_GUARD,
      // Endpoint refresh never sets the pane key, so this guard can precede stdin capture.
      'if "%LOOM_PANE_KEY%"=="" exit /b 0',
      // UUID suffixes and sanitized legacy delimiters keep filenames safe.
      'set "LOOM_STATUSLINE_PANE_ID=%LOOM_PANE_KEY:~-36%"',
      'set "LOOM_STATUSLINE_PANE_ID=%LOOM_STATUSLINE_PANE_ID::=_%"',
      // Buffer before spawning curl; per-pane names avoid same-second %RANDOM% collisions.
      'set "LOOM_STATUSLINE_PAYLOAD_FILE=%TEMP%\\loom-claude-statusline-%LOOM_STATUSLINE_PANE_ID%.tmp"',
      `${WINDOWS_HOOK_STDIN_READER} >"%LOOM_STATUSLINE_PAYLOAD_FILE%" 2>nul`,
      // Builtin throttling avoids findstr and curl spawns on streaming ticks.
      'set "LOOM_STATUSLINE_STAMP_FILE=%TEMP%\\loom-claude-statusline-last-%LOOM_STATUSLINE_PANE_ID%.tmp"',
      'set "LOOM_STATUSLINE_NOW="',
      'set "LOOM_STATUSLINE_TIME=%TIME: =0%"',
      'for /f "tokens=1-3 delims=:.," %%a in ("%LOOM_STATUSLINE_TIME%") do set /a "LOOM_STATUSLINE_NOW=(1%%a %% 100)*3600+(1%%b %% 100)*60+(1%%c %% 100)" 2>nul',
      'set "LOOM_STATUSLINE_LAST="',
      'set "LOOM_STATUSLINE_ELAPSED="',
      'if exist "%LOOM_STATUSLINE_STAMP_FILE%" set /p LOOM_STATUSLINE_LAST=<"%LOOM_STATUSLINE_STAMP_FILE%"',
      'if defined LOOM_STATUSLINE_LAST for /f "delims=0123456789" %%d in ("%LOOM_STATUSLINE_LAST%") do set "LOOM_STATUSLINE_LAST="',
      'if defined LOOM_STATUSLINE_NOW if defined LOOM_STATUSLINE_LAST set /a "LOOM_STATUSLINE_ELAPSED=LOOM_STATUSLINE_NOW-LOOM_STATUSLINE_LAST" 2>nul',
      `if not defined LOOM_STATUSLINE_ELAPSED goto :${STATUSLINE_PROBE_LABEL}`,
      `if %LOOM_STATUSLINE_ELAPSED% GEQ 0 if %LOOM_STATUSLINE_ELAPSED% LSS ${CLAUDE_STATUSLINE_MIN_POST_INTERVAL_SECONDS} goto :${STATUSLINE_CLEANUP_LABEL}`,
      `:${STATUSLINE_PROBE_LABEL}`,
      // Non-subscriber payloads lack rate_limits; skip their endpoint lookup and curl spawn.
      // Escaped quotes match the JSON key, avoiding false matches in paths.
      '"%SystemRoot%\\System32\\findstr.exe" /c:\\"rate_limits\\" "%LOOM_STATUSLINE_PAYLOAD_FILE%" >nul 2>nul',
      `if errorlevel 1 goto :${STATUSLINE_CLEANUP_LABEL}`,
      // Refresh stale endpoint coordinates after Loom restarts, falling back to PTY env.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      `if "%LOOM_AGENT_HOOK_PORT%"=="" goto :${STATUSLINE_CLEANUP_LABEL}`,
      `if "%LOOM_AGENT_HOOK_TOKEN%"=="" goto :${STATUSLINE_CLEANUP_LABEL}`,
      // Stamp only eligible posts so skipped ticks never postpone the next post.
      'if defined LOOM_STATUSLINE_NOW (>"%LOOM_STATUSLINE_STAMP_FILE%" echo %LOOM_STATUSLINE_NOW%)',
      // An always-defined field posts empty configDir when unset, rather than a literal %VAR%.
      'set "LOOM_STATUSLINE_CONFIG_DIR_FIELD=configDir="',
      'if defined CLAUDE_CONFIG_DIR set "LOOM_STATUSLINE_CONFIG_DIR_FIELD=configDir=%CLAUDE_CONFIG_DIR%"',
      'set "LOOM_HOOK_CURL_CFG="',
      'if defined LOOM_AGENT_HOOK_CURL_CONFIG if exist "%LOOM_AGENT_HOOK_CURL_CONFIG%" set "LOOM_HOOK_CURL_CFG=%LOOM_AGENT_HOOK_CURL_CONFIG%"',
      'if defined LOOM_HOOK_CURL_CFG (',
      [
        '  "%SystemRoot%\\System32\\curl.exe" -sS -X POST',
        `"http://127.0.0.1:%LOOM_AGENT_HOOK_PORT%${CLAUDE_STATUSLINE_PATHNAME}"`,
        '--connect-timeout 0.5 --max-time 1.5 --noproxy "127.0.0.1"',
        '-H "Content-Type: application/x-www-form-urlencoded"',
        '-K "%LOOM_HOOK_CURL_CFG%"',
        '--data-urlencode "paneKey=%LOOM_PANE_KEY%"',
        '--data-urlencode "%LOOM_STATUSLINE_CONFIG_DIR_FIELD%"',
        '--data-urlencode "env=%LOOM_AGENT_HOOK_ENV%"',
        '--data-urlencode "version=%LOOM_AGENT_HOOK_VERSION%"',
        '--data-urlencode "payload@%LOOM_STATUSLINE_PAYLOAD_FILE%"',
        '>nul 2>&1'
      ].join(' '),
      ') else (',
      [
        '  "%SystemRoot%\\System32\\curl.exe" -sS -X POST',
        `"http://127.0.0.1:%LOOM_AGENT_HOOK_PORT%${CLAUDE_STATUSLINE_PATHNAME}"`,
        '--connect-timeout 0.5 --max-time 1.5 --noproxy "127.0.0.1"',
        '-H "Content-Type: application/x-www-form-urlencoded"',
        '-H "X-Loom-Agent-Hook-Token: %LOOM_AGENT_HOOK_TOKEN%"',
        '--data-urlencode "paneKey=%LOOM_PANE_KEY%"',
        '--data-urlencode "%LOOM_STATUSLINE_CONFIG_DIR_FIELD%"',
        '--data-urlencode "env=%LOOM_AGENT_HOOK_ENV%"',
        '--data-urlencode "version=%LOOM_AGENT_HOOK_VERSION%"',
        '--data-urlencode "payload@%LOOM_STATUSLINE_PAYLOAD_FILE%"',
        '>nul 2>&1'
      ].join(' '),
      ')',
      `:${STATUSLINE_CLEANUP_LABEL}`,
      'del "%LOOM_STATUSLINE_PAYLOAD_FILE%" >nul 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    // Builtin capture avoids per-tick cat spawns.
    'payload=',
    'while IFS= read -r loom_statusline_line || [ -n "$loom_statusline_line" ]; do',
    '  payload="${payload}${loom_statusline_line}\n"',
    'done',
    'payload=${payload%?}',
    'if [ -z "$payload" ]; then',
    '  exit 0',
    'fi',
    ...buildPosixClaudeBackgroundJobGuardLines(),
    // Non-subscriber payloads lack rate_limits; avoid spawning curl for them.
    'case "$payload" in',
    '  *\'"rate_limits"\'*) ;;',
    '  *) exit 0 ;;',
    'esac',
    'if [ -n "$LOOM_AGENT_HOOK_ENDPOINT" ] && [ -r "$LOOM_AGENT_HOOK_ENDPOINT" ]; then',
    '  . "$LOOM_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    'fi',
    'if [ -z "$LOOM_AGENT_HOOK_PORT" ] || [ -z "$LOOM_AGENT_HOOK_TOKEN" ] || [ -z "$LOOM_PANE_KEY" ]; then',
    '  exit 0',
    'fi',
    // The stable leaf UUID excludes path-unsafe and overlong tab IDs.
    'loom_statusline_pane_id=${LOOM_PANE_KEY##*:}',
    // Legacy numeric leaf IDs were tab-local; include a safe tab ID to isolate their stamps.
    'case "$loom_statusline_pane_id" in',
    "  ''|*[!0-9]*) ;;",
    '  *)',
    '    loom_statusline_tab_id=${LOOM_PANE_KEY%:*}',
    '    case "$loom_statusline_tab_id" in',
    "      ''|*[!A-Za-z0-9._-]*) ;;",
    '      *) loom_statusline_pane_id="${loom_statusline_tab_id}_${loom_statusline_pane_id}" ;;',
    '    esac',
    '    ;;',
    'esac',
    'loom_statusline_stamp="${TMPDIR:-/tmp}/loom-claude-statusline-last-${loom_statusline_pane_id}"',
    // Use the payload clock to avoid per-tick date spawns; fall back if the schema changes.
    'loom_statusline_now=',
    'case "$payload" in',
    '  *\'"total_duration_ms"\'*)',
    '    loom_statusline_duration=${payload#*\'"total_duration_ms"\'}',
    '    loom_statusline_duration=${loom_statusline_duration#*:}',
    '    loom_statusline_duration=${loom_statusline_duration#"${loom_statusline_duration%%[![:space:]]*}"}',
    '    loom_statusline_duration=${loom_statusline_duration%%[!0-9]*}',
    '    case "$loom_statusline_duration" in',
    '      0|[1-9]|[1-9][0-9]*)',
    '        if [ "${#loom_statusline_duration}" -le 15 ]; then',
    '          loom_statusline_now=$((loom_statusline_duration / 1000))',
    '        fi',
    '        ;;',
    '    esac',
    '    ;;',
    'esac',
    'if [ -z "$loom_statusline_now" ]; then',
    '  loom_statusline_now=$(date +%s 2>/dev/null) || loom_statusline_now=',
    'fi',
    // Canonical decimals avoid fatal dash octal errors (008); malformed stamps must fail open.
    'case "$loom_statusline_now" in 0|[1-9]|[1-9][0-9]*) ;; *) loom_statusline_now= ;; esac',
    'if [ -n "$loom_statusline_now" ] && [ -f "$loom_statusline_stamp" ]; then',
    '  loom_statusline_last=',
    '  IFS= read -r loom_statusline_last <"$loom_statusline_stamp" 2>/dev/null || :',
    '  case "$loom_statusline_last" in 0|[1-9]|[1-9][0-9]*) ;; *) loom_statusline_last= ;; esac',
    '  if [ "${#loom_statusline_last}" -gt 15 ]; then loom_statusline_last=; fi',
    '  if [ -n "$loom_statusline_last" ]; then',
    '    loom_statusline_elapsed=$((loom_statusline_now - loom_statusline_last))',
    `    if [ "$loom_statusline_elapsed" -ge 0 ] && [ "$loom_statusline_elapsed" -lt ${CLAUDE_STATUSLINE_MIN_POST_INTERVAL_SECONDS} ]; then`,
    '      exit 0',
    '    fi',
    '  fi',
    'fi',
    'if [ -n "$loom_statusline_now" ]; then',
    '  printf \'%s\' "$loom_statusline_now" >"$loom_statusline_stamp" 2>/dev/null || :',
    'fi',
    ...buildPosixFormHookPostCommand({
      pathname: CLAUDE_STATUSLINE_PATHNAME,
      dataUrlencodeFields: [
        'paneKey=${LOOM_PANE_KEY}',
        'configDir=${CLAUDE_CONFIG_DIR}',
        'env=${LOOM_AGENT_HOOK_ENV}',
        'version=${LOOM_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || true'
    }),
    'exit 0',
    ''
  ].join('\n')
}
