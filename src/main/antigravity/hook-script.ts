import {
  buildPosixFormHookPostCommand,
  buildPosixHookMetadataCacheLines
} from '../agent-hooks/installation/scripts/hook-post-command'
import { buildHookProcessCapture } from '../agent-hooks/installation/scripts/hook-process-capture'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  POSIX_HOOK_BOUNDED_STDIN,
  buildPosixHookSpoolLines,
  buildWindowsHookEnvironmentGuardLines
} from '../agent-hooks/installation/scripts/hook-stdin-contract'
import { WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME } from '../agent-hooks/installation/commands/windows-native-hook-executable'

// Matches ANTIGRAVITY_HANDLED_EXIT_CODE in native/windows-agent-hook/src/main.rs.
const ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE = 17

export function getManagedScript(
  target: 'local' | 'posix' = 'local',
  windowsRuntimePath = process.execPath
): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      // Delayed expansion corrupts literal ! characters in paths and hook coordinates.
      'setlocal DisableDelayedExpansion',
      'if /I "%LOOM_ANTIGRAVITY_EVENT%"=="Stop" (',
      '  echo {"decision":""}',
      ') else if /I not "%LOOM_ANTIGRAVITY_EVENT%"=="PreToolUse" (',
      '  echo {}',
      ')',
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      ...buildWindowsHookEnvironmentGuardLines(),
      // The native reader skips an Electron start, whose cost under load hit agy's 10 s kill (#41298).
      // Drop its stdout: an older copy prints {}, which agy reads as deny. Only the handled code
      // proves this build read stdin; an older copy (0) or a failed start falls back to Node, and a
      // crash (negative NTSTATUS) may have consumed stdin, so it skips a duplicate post.
      `if exist "%~dp0${WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME}" (`,
      `  "%~dp0${WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME}" antigravity >nul 2>nul`,
      `  if errorlevel ${ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE} if not errorlevel ${ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE + 1} exit /b 0`,
      '  if not errorlevel 0 exit /b 0',
      ')',
      'set "ELECTRON_RUN_AS_NODE=1"',
      'set "BUN_BE_BUN=1"',
      'set "BUN_OPTIONS="',
      `if not defined LOOM_AGENT_HOOK_NODE set "LOOM_AGENT_HOOK_NODE=${windowsRuntimePath.replaceAll('%', '%%')}"`,
      // Run from Loom's own hooks directory so BUN_BE_BUN cannot autoload untrusted repo bunfig.toml/.env; fail closed if pushd fails.
      'pushd "%~dp0" >nul 2>nul || exit /b 0',
      '"%LOOM_AGENT_HOOK_NODE%" "%~dp0antigravity-hook-post.cjs" >nul 2>nul',
      'popd >nul 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    'case "$LOOM_ANTIGRAVITY_EVENT" in',
    '  Stop)',
    '    printf \'{"decision":""}\\n\'',
    '    ;;',
    '  PreToolUse)',
    '    ;;',
    '  *)',
    '    printf "{}\\n"',
    '    ;;',
    'esac',
    // Events without stdin still need a status post.
    ...buildPosixHookPayloadCapture('empty-object', POSIX_HOOK_BOUNDED_STDIN),
    'loom_hook_tool_event=',
    'case "${LOOM_ANTIGRAVITY_EVENT:-}" in PreToolUse|PostToolUse|PostToolUseFailure|PostToolBatch) loom_hook_tool_event=1 ;; esac',
    ...buildPosixHookMetadataCacheLines(),
    ...buildHookProcessCapture({ reuseOnToolEvents: true, createCacheFile: true }),
    ...buildPosixHookSpoolLines('antigravity', 'LOOM_ANTIGRAVITY_EVENT'),
    'if [ -n "$LOOM_AGENT_HOOK_ENDPOINT" ] && [ -r "$LOOM_AGENT_HOOK_ENDPOINT" ]; then',
    '  . "$LOOM_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    'fi',
    'if [ -z "$LOOM_AGENT_HOOK_PORT" ] || [ -z "$LOOM_AGENT_HOOK_TOKEN" ] || [ -z "$LOOM_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    // Keep large payloads and tokens off command lines.
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/antigravity',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${LOOM_PANE_KEY}',
        'tabId=${LOOM_TAB_ID}',
        'worktreeId=${LOOM_WORKTREE_ID}',
        'env=${LOOM_AGENT_HOOK_ENV}',
        'version=${LOOM_AGENT_HOOK_VERSION}',
        'hook_event_name=${LOOM_ANTIGRAVITY_EVENT}',
        'agentProcess=${loom_agent_process}',
        'tmuxPane=${loom_tmux_pane}'
      ],
      suffix: ' >/dev/null 2>&1 || spool_hook_event'
    }),
    'exit 0',
    ''
  ].join('\n')
}

export function getWindowsWrapperScript(eventName: string): string {
  return [
    '@echo off',
    // Preserve literal ! characters in the percent-expanded hooks path.
    'setlocal DisableDelayedExpansion',
    `set "LOOM_ANTIGRAVITY_EVENT=${eventName}"`,
    'set "LOOM_ANTIGRAVITY_CORE=%~dp0antigravity-hook.cmd"',
    'if not exist "%LOOM_ANTIGRAVITY_CORE%" goto :missing_core',
    '"%LOOM_ANTIGRAVITY_CORE%"',
    ':missing_core',
    'if /I "%LOOM_ANTIGRAVITY_EVENT%"=="Stop" (',
    '  echo {"decision":""}',
    ') else if /I not "%LOOM_ANTIGRAVITY_EVENT%"=="PreToolUse" (',
    '  echo {}',
    ')',
    ...buildWindowsHookEnvironmentGuardLines(),
    'exit /b 0',
    ''
  ].join('\r\n')
}
