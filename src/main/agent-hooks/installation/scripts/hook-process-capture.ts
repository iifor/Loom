/** Capture before Loom inserts its managed-script shell. */
export const HOOK_PARENT_CAPTURE = 'LOOM_HOOK_AGENT_PID="${PPID:-}"; export LOOM_HOOK_AGENT_PID; '

const DARWIN_PS_CAPTURE = [
  '    loom_agent_cmdline=$(exec /bin/ps -p "$loom_agent_pid" -o ppid=,args= 2>/dev/null)',
  '    loom_agent_cmdline=${loom_agent_cmdline#"${loom_agent_cmdline%%[! ]*}"}',
  '    loom_agent_ppid=${loom_agent_cmdline%% *}',
  '    loom_agent_cmdline=${loom_agent_cmdline#* }',
  '    loom_agent_cmdline=${loom_agent_cmdline#"${loom_agent_cmdline%%[! ]*}"}',
  // Match the shell on argv[0] only: an agent's prompt in its args can quote this wrapper.
  '    case "${loom_agent_cmdline%% *}" in sh|*/sh|dash|*/dash|bash|*/bash|zsh|*/zsh)',
  '      case "$loom_agent_cmdline" in *LOOM_HOOK_AGENT_PID=*)',
  '        case "$loom_agent_ppid" in ""|0|1|*[!0-9]*) ;; *) loom_agent_pid=$loom_agent_ppid ;; esac ;; esac ;; esac',
  // Match the host probe's timezone when comparing local-time lstart strings.
  '    loom_agent_start=$(TZ=UTC0 LC_ALL=C exec /bin/ps -p "$loom_agent_pid" -o lstart= 2>/dev/null)',
  '    loom_agent_start=${loom_agent_start#"${loom_agent_start%%[! ]*}"}',
  '    loom_agent_start=${loom_agent_start%"${loom_agent_start##*[! ]}"}',
  '    [ -z "$loom_agent_start" ] || loom_agent_process="{\\"pid\\":$loom_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\"$loom_agent_start\\"}"'
]

/** Linux reads /proc; macOS needs ps. With `reuseOnToolEvents`, a tool event (`loom_hook_tool_event`, set by
 *  the hook script) takes the pane's last ps answer for the same PID and launch; every other event asks ps
 *  again (Claude sends SessionStart first and Antigravity sends PreInvocation first), so a reused PID never
 *  inherits an old answer. Needs `buildPosixHookMetadataCacheLines` first. */
export function buildHookProcessCapture(
  options: { reuseOnToolEvents?: boolean; createCacheFile?: boolean } = {}
): string[] {
  const writeGuard = options.createCacheFile
    ? '[ -z "$loom_agent_cache" ] || { [ ! -f "$loom_agent_cache" ] && [ -z "$loom_agent_record" ]; }'
    : '[ ! -f "$loom_agent_cache" ]'
  const darwin = options.reuseOnToolEvents
    ? [
        '    loom_agent_cache= loom_agent_cached= loom_agent_header= loom_agent_key="$loom_agent_pid ${#LOOM_AGENT_LAUNCH_TOKEN}:${LOOM_AGENT_LAUNCH_TOKEN:-}"',
        // The pane's header cache file holds the record as its second line.
        '    if loom_hook_cache_file; then',
        '      loom_agent_cache=$loom_hook_cache_path',
        '      loom_hook_cache_read',
        '      loom_agent_header=$loom_hook_cache_line loom_agent_cached=$loom_hook_cache_agent',
        '    fi',
        `    case "\${loom_hook_tool_event:-}:$loom_agent_cached" in "1:$loom_agent_key {\\"pid\\":$loom_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\""?*'"}') loom_agent_process=\${loom_agent_cached#"$loom_agent_key "} ;; esac`,
        '    if [ -z "$loom_agent_process" ]; then',
        ...DARWIN_PS_CAPTURE.map((line) => `  ${line}`),
        // Only the hook's own caller (an unwrapped shell's PID is new on every run), and never over another
        // live agent sharing the pane, which would evict it on every switch.
        '      loom_agent_owner=${loom_agent_cached%% *}',
        '      case "$loom_agent_owner" in ""|*[!0-9]*|"$loom_agent_pid") ;; *) ! kill -0 "$loom_agent_owner" 2>/dev/null || loom_agent_cache= ;; esac',
        // A failed ps empties the record, so a later tool event can't reuse another process's answer.
        '      loom_agent_record=${loom_agent_process:+"$loom_agent_key $loom_agent_process"}',
        `      ${writeGuard} || [ "$loom_agent_pid" != "\${LOOM_HOOK_AGENT_PID:-}" ] || [ "$loom_agent_cached" = "$loom_agent_record" ] || loom_hook_cache_write "$loom_agent_cache" "$loom_agent_header" "$loom_agent_record"`,
        '    fi'
      ]
    : DARWIN_PS_CAPTURE
  return [
    'loom_agent_process= loom_agent_pid="${LOOM_HOOK_AGENT_PID:-}"',
    // Field 2 after the command name is ppid; field 20 is the start time in clock ticks since boot.
    'loom_agent_stat_fields() { loom_agent_ppid=${2-}; loom_agent_start=${20-}; }',
    '[ -z "${LOOM_PANE_KEY:-}" ] || case "$loom_agent_pid" in ""|*[!0-9]*) ;; *)',
    '  if [ -r "/proc/$loom_agent_pid/stat" ]; then',
    '    loom_agent_stat= loom_agent_line= loom_agent_boot= loom_agent_start= loom_agent_ppid= loom_agent_cmdline=',
    // Read to EOF: a command name may contain a newline, and the strip below takes the last ") ".
    '    while IFS= read -r loom_agent_line || [ -n "$loom_agent_line" ]; do loom_agent_stat="$loom_agent_stat$loom_agent_line "; loom_agent_line=; done 2>/dev/null < "/proc/$loom_agent_pid/stat"',
    '    loom_agent_stat_fields ${loom_agent_stat##*) }',
    // agy runs hooks via `sh -c`; a shell that forks for it leaves $PPID on that short-lived wrapper.
    '    case "${loom_agent_stat%%) *}" in *" (sh"|*" (dash"|*" (bash"|*" (zsh")',
    '      while IFS= read -r loom_agent_line || [ -n "$loom_agent_line" ]; do loom_agent_cmdline="$loom_agent_cmdline$loom_agent_line "; loom_agent_line=; done 2>/dev/null < "/proc/$loom_agent_pid/cmdline"',
    '      case "$loom_agent_cmdline" in *LOOM_HOOK_AGENT_PID=*)',
    '        case "$loom_agent_ppid" in ""|0|1|*[!0-9]*) ;; *)',
    '          if [ -r "/proc/$loom_agent_ppid/stat" ]; then',
    '            loom_agent_pid=$loom_agent_ppid loom_agent_stat= loom_agent_line= loom_agent_start=',
    '            while IFS= read -r loom_agent_line || [ -n "$loom_agent_line" ]; do loom_agent_stat="$loom_agent_stat$loom_agent_line "; loom_agent_line=; done 2>/dev/null < "/proc/$loom_agent_pid/stat"',
    '            loom_agent_stat_fields ${loom_agent_stat##*) }',
    '          fi ;; esac ;; esac ;; esac',
    '    IFS= read -r loom_agent_boot 2>/dev/null < /proc/sys/kernel/random/boot_id',
    '    case "$loom_agent_start" in ""|*[!0-9]*) ;; *)',
    '      [ -z "$loom_agent_boot" ] || loom_agent_process="{\\"pid\\":$loom_agent_pid,\\"platform\\":\\"linux\\",\\"startTime\\":\\"$loom_agent_boot:$loom_agent_start\\"}" ;; esac',
    // Bash sets OSTYPE on macOS; other shells still ask uname.
    '  elif case "${OSTYPE-}" in darwin*) ;; *) [ "$(uname -s 2>/dev/null)" = Darwin ] ;; esac; then',
    ...darwin,
    '  fi ;;',
    'esac',
    ...buildHookTmuxPaneCapture()
  ]
}

/** A tmux pane's own server, socket and pane id: a hook from inside tmux names a conversation its
 *  server, not the Loom pane, keeps alive; also a lookup hint for the host's attachment check. */
export function buildHookTmuxPaneCapture(): string[] {
  return [
    'loom_tmux_pane=',
    'case "${TMUX_PANE:-}" in %[0-9]*) [ -z "${TMUX:-}" ] || loom_tmux_pane="$TMUX_PANE ${TMUX%,*,*}" ;; esac',
    '[ "$loom_tmux_pane" != "${LOOM_INHERITED_TMUX:-}" ] || loom_tmux_pane='
  ]
}
