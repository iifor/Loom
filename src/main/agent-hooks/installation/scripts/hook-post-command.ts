import type { AgentHookSource } from '../../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { LOOM_HOOK_RAW_JSON_TRANSPORT } from '../../../../shared/agent-hook-listener/configuration/agent-hook-types'
import { AGENT_HOOK_METADATA_CACHE_DIR } from '../../../../shared/agent-hook-listener/transport/agent-hook-spool'
import {
  escapeCurlConfigValueLines,
  posixCurlCommand,
  resolveCurlFdLine,
  resolveEndpointCurlConfigLines
} from './posix-hook-curl-config'

export {
  buildPosixFormHookPostCommand,
  posixCurlCommand,
  type PosixFormHookPostOptions
} from './posix-hook-curl-config'

const PACK_HOOK_METADATA = `printf '%s\\037%s\\037%s\\037%s\\037%s\\037%s' "$LOOM_PANE_KEY" "$LOOM_TAB_ID" "$LOOM_AGENT_LAUNCH_TOKEN" "$LOOM_WORKTREE_ID" "$LOOM_AGENT_HOOK_ENV" "$LOOM_AGENT_HOOK_VERSION" | base64 | tr -d '\\n'`

/** Defines the pane's file in the endpoint's metadata cache: `loom_hook_cache_file` names it,
 *  `loom_hook_cache_read` reads its two lines (packed header, agent process) and `loom_hook_cache_write`
 *  replaces it; and `loom_hook_pack_metadata`, which reuses the packed header and sibling `.curl` config
 *  while every input matches. */
export function buildPosixHookMetadataCacheLines(): string[] {
  return [
    'loom_hook_cache_file() {',
    '  loom_hook_cache_path=',
    // A stale variable must not create state for an absent Loom installation.
    '  [ -r "${LOOM_AGENT_HOOK_ENDPOINT:-}" ] || return 1',
    '  loom_hook_cache_id=$LOOM_PANE_KEY',
    // Name it like the spool file, which may sit on a Windows drive under WSL.
    '  while :; do case "$loom_hook_cache_id" in *[/:]*) loom_hook_cache_id="${loom_hook_cache_id%%[/:]*}_${loom_hook_cache_id#*[/:]}" ;; *) break ;; esac; done',
    `  loom_hook_cache_path="\${LOOM_AGENT_HOOK_ENDPOINT%/*}/${AGENT_HOOK_METADATA_CACHE_DIR}/pane-$loom_hook_cache_id"`,
    '}',
    // Older scripts read only the first line, and rewrite the file without the second.
    'loom_hook_cache_read() {',
    '  loom_hook_cache_line= loom_hook_cache_agent=',
    '  [ -r "$loom_hook_cache_path" ] || return 0',
    '  { IFS= read -r loom_hook_cache_line; IFS= read -r loom_hook_cache_agent; } 2>/dev/null < "$loom_hook_cache_path"',
    '}',
    'loom_hook_cache_write() {',
    '  [ -d "${1%/*}" ] || mkdir -m 700 "${1%/*}" 2>/dev/null || return 0',
    '  umask 077',
    // Rename so a concurrent event never reads half a line; a failed write must not leave the old lines.
    // `true`, not `:`: a failed redirect on a special builtin exits a POSIX shell.
    `  printf '%s\\n' "$2" \${3:+"$3"} 2>/dev/null > "$1.$$" && mv -f "$1.$$" "$1" 2>/dev/null || { true 2>/dev/null > "$1"; [ ! -e "$1.$$" ] || rm -f "$1.$$" 2>/dev/null; }`,
    '}',
    'loom_hook_meta_curl_write() {',
    '  [ -d "${1%/*}" ] || mkdir -m 700 "${1%/*}" 2>/dev/null || return 1',
    '  umask 077',
    // Keep packed metadata (which embeds launchToken) in an owner-only curl config off argv.
    `  printf 'header = "X-Loom-Agent-Hook-Meta: %s"\\n' "$2" 2>/dev/null > "$1.curl.$$" && mv -f "$1.curl.$$" "$1.curl" 2>/dev/null || { rm -f "$1.curl" "$1.curl.$$" 2>/dev/null; return 1; }`,
    '}',
    'loom_hook_pack_metadata() {',
    // Length prefixes keep different inputs from forming the same key.
    '  loom_hook_meta_key="${#LOOM_PANE_KEY}:$LOOM_PANE_KEY ${#LOOM_TAB_ID}:$LOOM_TAB_ID ${#LOOM_AGENT_LAUNCH_TOKEN}:$LOOM_AGENT_LAUNCH_TOKEN ${#LOOM_WORKTREE_ID}:$LOOM_WORKTREE_ID ${#LOOM_AGENT_HOOK_ENV}:$LOOM_AGENT_HOOK_ENV ${#LOOM_AGENT_HOOK_VERSION}:$LOOM_AGENT_HOOK_VERSION"',
    '  loom_hook_meta_file= loom_hook_meta_curl= loom_hook_cache_agent=',
    '  if loom_hook_cache_file; then',
    '    loom_hook_meta_file=$loom_hook_cache_path',
    '    loom_hook_cache_read',
    '    loom_hook_metadata=${loom_hook_cache_line%% *}',
    '    if [ -n "$loom_hook_metadata" ] && [ "${loom_hook_cache_line#* }" = "$loom_hook_meta_key" ]; then',
    '      loom_hook_meta_curl_line=',
    '      [ ! -r "$loom_hook_meta_file.curl" ] || { IFS= read -r loom_hook_meta_curl_line; } 2>/dev/null < "$loom_hook_meta_file.curl"',
    '      if [ "$loom_hook_meta_curl_line" = "header = \\"X-Loom-Agent-Hook-Meta: $loom_hook_metadata\\"" ] || loom_hook_meta_curl_write "$loom_hook_meta_file" "$loom_hook_metadata"; then',
    '        loom_hook_meta_curl="$loom_hook_meta_file.curl"',
    '      fi',
    '      return 0',
    '    fi',
    '  fi',
    `  loom_hook_metadata=$(${PACK_HOOK_METADATA}) && [ -n "$loom_hook_metadata" ] || return 1`,
    '  if [ -n "$loom_hook_meta_file" ]; then',
    // Write .curl before the cache key so a concurrent hit on the new key never observes an older .curl.
    '    if loom_hook_meta_curl_write "$loom_hook_meta_file" "$loom_hook_metadata"; then',
    '      loom_hook_meta_curl="$loom_hook_meta_file.curl"',
    '    fi',
    '    loom_hook_cache_write "$loom_hook_meta_file" "$loom_hook_metadata $loom_hook_meta_key" "$loom_hook_cache_agent"',
    '  fi',
    '  return 0',
    '}'
  ]
}

type PosixAgentHookPostOptions = {
  curlCommand?: string
  indent?: string
  decisionHeaderVar?: string
  /** Take the header from `buildPosixHookMetadataCacheLines` instead of packing it every event. */
  cachedMetadata?: boolean
  /** Convert -K config paths via wslpath when curlCommand may resolve to Windows curl.exe under WSL. */
  windowsCurlFallback?: boolean
}

export function buildPosixAgentHookPostCommand(
  source: AgentHookSource,
  options: PosixAgentHookPostOptions = {}
): string[] {
  const rawCurlCommand = options.curlCommand ?? 'curl'
  const curlCommand = posixCurlCommand(rawCurlCommand)
  const indent = options.indent ?? '  '
  // Only Claude's and Codex's scripts capture this; the host checks the attachment before trusting it.
  const tmux = source === 'claude' || source === 'codex'
  // Names the decision format the script prints; absent, Loom never waits on plugins.
  const decisionLine = options.decisionHeaderVar
    ? `-H "X-Loom-Hook-Decision: \${${options.decisionHeaderVar}:-}" \\`
    : null
  const url = `"http://127.0.0.1:\${LOOM_AGENT_HOOK_PORT}/hook/${source}"`
  const packMetadata = options.cachedMetadata
    ? ['  loom_hook_pack_metadata && {']
    : [`  loom_hook_metadata=$(${PACK_HOOK_METADATA}) &&`, '  [ -n "$loom_hook_metadata" ] && {']

  const rawJsonInvoke = (
    cfgFlags: readonly string[],
    lineIndent: string,
    prefix = '',
    suffix = ''
  ): string[] => [
    `${lineIndent}${prefix}printf '%s' "$payload" | ${curlCommand} -sS -X POST ${url} \\`,
    `${lineIndent}${indent}--connect-timeout "\${connect_timeout:-0.5}" --max-time "\${max_time:-1.5}" \\`,
    `${lineIndent}${indent}--noproxy "127.0.0.1" \\`,
    ...cfgFlags.map((flag) => `${lineIndent}${indent}${flag} \\`),
    `${lineIndent}${indent}-H "Content-Type: application/json" \\`,
    `${lineIndent}${indent}-H "X-Loom-Agent-Hook-Meta-Encoding: base64" \\`,
    `${lineIndent}${indent}-H "X-Loom-Agent-Process: \${loom_agent_process:-}" \\`,
    ...(tmux ? [`${lineIndent}${indent}-H "X-Loom-Tmux-Pane: \${loom_tmux_pane:-}" \\`] : []),
    ...(decisionLine ? [`${lineIndent}${indent}${decisionLine}`] : []),
    `${lineIndent}${indent}--data-binary @-${suffix}`
  ]

  const formInvoke = (
    cfgFlags: readonly string[],
    lineIndent: string,
    prefix = '',
    suffix = ''
  ): string[] => [
    `${lineIndent}${prefix}printf '%s' "$payload" | ${curlCommand} -sS -X POST ${url} \\`,
    `${lineIndent}${indent}--connect-timeout "\${connect_timeout:-0.5}" --max-time "\${max_time:-1.5}" \\`,
    `${lineIndent}${indent}--noproxy "127.0.0.1" \\`,
    ...cfgFlags.map((flag) => `${lineIndent}${indent}${flag} \\`),
    `${lineIndent}${indent}-H "Content-Type: application/x-www-form-urlencoded" \\`,
    ...(decisionLine ? [`${lineIndent}${indent}${decisionLine}`] : []),
    `${lineIndent}${indent}--data-urlencode "paneKey=\${LOOM_PANE_KEY}" \\`,
    `${lineIndent}${indent}--data-urlencode "tabId=\${LOOM_TAB_ID}" \\`,
    `${lineIndent}${indent}--data-urlencode "worktreeId=\${LOOM_WORKTREE_ID}" \\`,
    `${lineIndent}${indent}--data-urlencode "env=\${LOOM_AGENT_HOOK_ENV}" \\`,
    `${lineIndent}${indent}--data-urlencode "version=\${LOOM_AGENT_HOOK_VERSION}" \\`,
    `${lineIndent}${indent}--data-urlencode "agentProcess=\${loom_agent_process:-}" \\`,
    ...(tmux ? [`${lineIndent}${indent}--data-urlencode "tmuxPane=\${loom_tmux_pane:-}" \\`] : []),
    `${lineIndent}${indent}--data-urlencode "payload@-"${suffix}`
  ]

  const rawJsonWindowsBranch = options.windowsCurlFallback
    ? [
        `    case ${rawCurlCommand} in`,
        '      (*.exe)',
        '        loom_win_tok_cfg= loom_win_meta_cfg= loom_win_tmp_cfg=',
        '        [ -z "$loom_hook_token_cfg" ] || loom_win_tok_cfg=$(wslpath -w "$loom_hook_token_cfg" 2>/dev/null || true)',
        '        [ -z "${loom_hook_meta_curl:-}" ] || [ ! -r "$loom_hook_meta_curl" ] || loom_win_meta_cfg=$(wslpath -w "$loom_hook_meta_curl" 2>/dev/null || true)',
        '        if [ -n "$loom_win_tok_cfg" ] && [ -n "$loom_win_meta_cfg" ]; then',
        ...rawJsonInvoke(['-K "$loom_win_tok_cfg"', '-K "$loom_win_meta_cfg"'], '          '),
        '        else',
        ...escapeCurlConfigValueLines('loom_curl_tok', '"$LOOM_AGENT_HOOK_TOKEN"', '          '),
        '          umask 077',
        '          loom_win_tmp_cfg=$(mktemp "${TMPDIR:-/tmp}/.loom-hook-curl.XXXXXX" 2>/dev/null) &&',
        `          printf 'header = "X-Loom-Agent-Hook-Token: %s"\\nheader = "X-Loom-Agent-Hook-Meta: %s"\\n' "$loom_curl_tok" "$loom_hook_metadata" > "$loom_win_tmp_cfg" 2>/dev/null &&`,
        '          loom_win_tmp_path=$(wslpath -w "$loom_win_tmp_cfg" 2>/dev/null) &&',
        ...rawJsonInvoke(['-K "$loom_win_tmp_path"'], '          '),
        '          loom_win_rc=$?',
        '          [ -z "$loom_win_tmp_cfg" ] || rm -f "$loom_win_tmp_cfg" 2>/dev/null || :',
        '          (exit "$loom_win_rc")',
        '        fi',
        '        ;;',
        '      (*)'
      ]
    : []

  const rawJsonPosixIndent = options.windowsCurlFallback ? '        ' : '    '
  const rawJsonPosixBody = options.cachedMetadata
    ? [
        `${rawJsonPosixIndent}if [ -n "$loom_hook_token_cfg" ] && [ -n "\${loom_hook_meta_curl:-}" ] && [ -r "$loom_hook_meta_curl" ]; then`,
        ...rawJsonInvoke(
          ['-K "$loom_hook_token_cfg"', '-K "$loom_hook_meta_curl"'],
          `${rawJsonPosixIndent}  `
        ),
        `${rawJsonPosixIndent}else`,
        resolveCurlFdLine(`${rawJsonPosixIndent}  `),
        ...escapeCurlConfigValueLines(
          'loom_curl_tok',
          '"$LOOM_AGENT_HOOK_TOKEN"',
          `${rawJsonPosixIndent}  `
        ),
        ...rawJsonInvoke(
          ['-K "$loom_curl_fd"'],
          `${rawJsonPosixIndent}  `,
          `printf 'header = "X-Loom-Agent-Hook-Token: %s"\\nheader = "X-Loom-Agent-Hook-Meta: %s"\\n' "$loom_curl_tok" "$loom_hook_metadata" | { `,
          '; } 3<&0'
        ),
        `${rawJsonPosixIndent}fi`
      ]
    : [
        resolveCurlFdLine(rawJsonPosixIndent),
        ...escapeCurlConfigValueLines(
          'loom_curl_tok',
          '"$LOOM_AGENT_HOOK_TOKEN"',
          rawJsonPosixIndent
        ),
        ...rawJsonInvoke(
          ['-K "$loom_curl_fd"'],
          rawJsonPosixIndent,
          `printf 'header = "X-Loom-Agent-Hook-Token: %s"\\nheader = "X-Loom-Agent-Hook-Meta: %s"\\n' "$loom_curl_tok" "$loom_hook_metadata" | { `,
          '; } 3<&0'
        )
      ]

  const formWindowsBranch = options.windowsCurlFallback
    ? [
        `  case ${rawCurlCommand} in`,
        '    (*.exe)',
        ...escapeCurlConfigValueLines('loom_curl_tok', '"$LOOM_AGENT_HOOK_TOKEN"', '      '),
        ...escapeCurlConfigValueLines(
          'loom_curl_launch',
          '"${LOOM_AGENT_LAUNCH_TOKEN:-}"',
          '      '
        ),
        '      umask 077',
        '      loom_win_tmp_cfg=$(mktemp "${TMPDIR:-/tmp}/.loom-hook-curl.XXXXXX" 2>/dev/null) &&',
        `      printf 'header = "X-Loom-Agent-Hook-Token: %s"\\ndata-urlencode = "launchToken=%s"\\n' "$loom_curl_tok" "$loom_curl_launch" > "$loom_win_tmp_cfg" 2>/dev/null &&`,
        '      loom_win_tmp_path=$(wslpath -w "$loom_win_tmp_cfg" 2>/dev/null) &&',
        ...formInvoke(['-K "$loom_win_tmp_path"'], '      '),
        '      loom_win_rc=$?',
        '      [ -z "$loom_win_tmp_cfg" ] || rm -f "$loom_win_tmp_cfg" 2>/dev/null || :',
        '      (exit "$loom_win_rc")',
        '      ;;',
        '    (*)'
      ]
    : []

  const formPosixIndent = options.windowsCurlFallback ? '      ' : '  '
  const formPosixBody = [
    resolveCurlFdLine(formPosixIndent),
    ...escapeCurlConfigValueLines('loom_curl_tok', '"$LOOM_AGENT_HOOK_TOKEN"', formPosixIndent),
    ...escapeCurlConfigValueLines(
      'loom_curl_launch',
      '"${LOOM_AGENT_LAUNCH_TOKEN:-}"',
      formPosixIndent
    ),
    ...formInvoke(
      ['-K "$loom_curl_fd"'],
      formPosixIndent,
      `printf 'header = "X-Loom-Agent-Hook-Token: %s"\\ndata-urlencode = "launchToken=%s"\\n' "$loom_curl_tok" "$loom_curl_launch" | { `,
      '; } 3<&0'
    )
  ]

  return [
    `if [ "\${LOOM_AGENT_HOOK_TRANSPORT:-}" = "${LOOM_HOOK_RAW_JSON_TRANSPORT}" ] && command -v base64 >/dev/null 2>&1 && command -v tr >/dev/null 2>&1; then`,
    ...packMetadata,
    ...(options.cachedMetadata || options.windowsCurlFallback
      ? resolveEndpointCurlConfigLines('    ')
      : []),
    ...rawJsonWindowsBranch,
    ...rawJsonPosixBody,
    ...(options.windowsCurlFallback ? ['        ;;', '    esac'] : []),
    '  }',
    'else',
    ...formWindowsBranch,
    ...formPosixBody,
    ...(options.windowsCurlFallback ? ['      ;;', '  esac'] : []),
    'fi'
  ]
}
