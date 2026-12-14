import { ANTIGRAVITY_TUI_CONVERSATION_EVENT } from '../../shared/agent-hook-listener/providers/antigravity/antigravity-event-rules'
import { AGENT_HOOK_METADATA_CACHE_DIR } from '../../shared/agent-hook-listener/transport/agent-hook-spool'
import { WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME } from '../agent-hooks/installation/commands/windows-native-hook-executable'
import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import { buildHookProcessCapture } from '../agent-hooks/installation/scripts/hook-process-capture'
import {
  buildWindowsHookEnvironmentGuardLines,
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND
} from '../agent-hooks/installation/scripts/hook-stdin-contract'

const ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE = 17

// Report idle TUI conversation switches (/resume, /clear) silently so agy leaves title/statusLine untouched.
export function getAntigravityTuiStateScript(
  target: 'local' | 'posix' = 'local',
  windowsRuntimePath = process.execPath
): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      'if "%LOOM_PANE_KEY%"=="" exit /b 0',
      `set "LOOM_ANTIGRAVITY_EVENT=${ANTIGRAVITY_TUI_CONVERSATION_EVENT}"`,
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      ...buildWindowsHookEnvironmentGuardLines(),
      `if exist "%~dp0${WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME}" (`,
      `  "%~dp0${WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME}" antigravity >nul 2>nul`,
      `  if errorlevel ${ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE} if not errorlevel ${ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE + 1} exit /b 0`,
      '  if not errorlevel 0 exit /b 0',
      ')',
      'set "ELECTRON_RUN_AS_NODE=1"',
      'set "BUN_BE_BUN=1"',
      'set "BUN_OPTIONS="',
      `if not defined LOOM_AGENT_HOOK_NODE set "LOOM_AGENT_HOOK_NODE=${windowsRuntimePath.replaceAll('%', '%%')}"`,
      'pushd "%~dp0" >nul 2>nul || exit /b 0',
      '"%LOOM_AGENT_HOOK_NODE%" "%~dp0antigravity-hook-post.cjs" >nul 2>nul',
      'popd >nul 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    '[ -n "${LOOM_PANE_KEY:-}" ] || exit 0',
    'payload=',
    'while IFS= read -r loom_line || [ -n "$loom_line" ]; do payload="${payload}${loom_line}"; [ "${#payload}" -le 65536 ] || exit 0; done',
    'case "$payload" in *\'"agent_state":"idle"\'*|*\'"agent_state": "idle"\'*) ;; *) exit 0 ;; esac',
    'loom_conv_id=',
    'case "$payload" in *\'"conversation_id":"\'*) loom_conv_id=${payload#*\'"conversation_id":"\'} ; loom_conv_id=${loom_conv_id%%\'"\'*} ;; *\'"conversation_id": "\'*) loom_conv_id=${payload#*\'"conversation_id": "\'} ; loom_conv_id=${loom_conv_id%%\'"\'*} ;; esac',
    'case "$loom_conv_id" in [0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]) ;; *) exit 0 ;; esac',
    '[ -n "$LOOM_AGENT_HOOK_ENDPOINT" ] && [ -r "$LOOM_AGENT_HOOK_ENDPOINT" ] && . "$LOOM_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    '[ -n "$LOOM_AGENT_HOOK_PORT" ] && [ -n "$LOOM_AGENT_HOOK_TOKEN" ] || exit 0',
    'loom_stamp_file=',
    'loom_stamp_val="${LOOM_AGENT_HOOK_PORT}:${LOOM_HOOK_AGENT_PID:-}:${loom_conv_id}"',
    'if [ -r "${LOOM_AGENT_HOOK_ENDPOINT:-}" ]; then',
    '  loom_stamp_id=$LOOM_PANE_KEY',
    '  while :; do case "$loom_stamp_id" in *[/:]*) loom_stamp_id="${loom_stamp_id%%[/:]*}_${loom_stamp_id#*[/:]}" ;; *) break ;; esac; done',
    '  case "$loom_stamp_id" in',
    "    ''|*[!A-Za-z0-9._-]*) ;;",
    '    *)',
    `      loom_stamp_dir="\${LOOM_AGENT_HOOK_ENDPOINT%/*}/${AGENT_HOOK_METADATA_CACHE_DIR}"`,
    '      loom_stamp_file="${loom_stamp_dir}/agy-conv-${loom_stamp_id}"',
    '      loom_stamp_prev=',
    '      [ -r "$loom_stamp_file" ] && IFS= read -r loom_stamp_prev <"$loom_stamp_file" 2>/dev/null || :',
    '      [ "$loom_stamp_prev" = "$loom_stamp_val" ] && exit 0 ;;',
    '  esac',
    'fi',
    ...buildHookProcessCapture(),
    `LOOM_ANTIGRAVITY_EVENT=${ANTIGRAVITY_TUI_CONVERSATION_EVENT}`,
    'payload="{\\"conversation_id\\":\\"${loom_conv_id}\\",\\"agent_state\\":\\"idle\\"}"',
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
      failOnHttpError: true,
      suffix: ' >/dev/null 2>&1'
    }),
    'if [ "$?" -eq 0 ] && [ -n "$loom_stamp_file" ]; then',
    '  [ -d "$loom_stamp_dir" ] || mkdir -m 700 "$loom_stamp_dir" 2>/dev/null || :',
    '  umask 077',
    '  printf \'%s\\n\' "$loom_stamp_val" >"${loom_stamp_file}.$$" 2>/dev/null && mv -f "${loom_stamp_file}.$$" "$loom_stamp_file" 2>/dev/null || rm -f "${loom_stamp_file}.$$" 2>/dev/null',
    'fi',
    'exit 0',
    ''
  ].join('\n')
}
