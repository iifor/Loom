export const BASH_PROMPT_COMMAND_COMPOSITION_BLOCK = `# Finish bash-preexec's deferred install now; composing PROMPT_COMMAND would strand its install string.
# Not under function tracing: there Loom's chained DEBUG trap fires preexec during prompt hooks, pairing the wrong command.
# Not for a multi-element PROMPT_COMMAND before bash 5.1: the install rewrites only element 0, so preexec reports the later elements.
if [[ -n "\${__bp_install_string:-}" && -z "\${__bp_enable_subshells:-}" && ! -o functrace && "\${PROMPT_COMMAND[*]:-}" == *"$__bp_install_string"* ]] &&
  ! shopt -q extdebug &&
  { [[ "\${!PROMPT_COMMAND[*]}" == 0 ]] || (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); }; then
  # Its recursion guards skip the install's precmd run (the first prompt runs it) and keep this rcfile out of preexec.
  __bp_inside_precmd=1 __bp_inside_preexec=1
  eval "$__bp_install_string"
  __bp_preexec_interactive_mode=""
  __bp_inside_precmd=0 __bp_inside_preexec=0
fi
__loom_normalize_prompt_command_part() {
  local __loom_value="$1" __loom_output_name="$2" __loom_character __loom_chunk
  local __loom_value_length=\${#1} __loom_suffix_length=0 __loom_backslash_length=0
  local __loom_output_length __loom_scan_start
  while (( __loom_value_length - __loom_suffix_length >= 1024 )); do
    __loom_scan_start=$(( __loom_value_length - __loom_suffix_length - 1024 ))
    __loom_chunk="\${__loom_value:__loom_scan_start:1024}"
    case "$__loom_chunk" in
      *[!$' \\t\\n;']*) break ;;
      *) __loom_suffix_length=$(( __loom_suffix_length + 1024 )) ;;
    esac
  done
  while (( __loom_suffix_length < __loom_value_length )); do
    __loom_character="\${__loom_value: -__loom_suffix_length - 1:1}"
    case "$__loom_character" in
      ' '|$'\\t'|$'\\n'|';') __loom_suffix_length=$(( __loom_suffix_length + 1 )) ;;
      *) break ;;
    esac
  done
  __loom_output_length=$(( \${#__loom_value} - __loom_suffix_length ))
  while (( __loom_output_length - __loom_backslash_length >= 1024 )); do
    __loom_scan_start=$(( __loom_output_length - __loom_backslash_length - 1024 ))
    __loom_chunk="\${__loom_value:__loom_scan_start:1024}"
    case "$__loom_chunk" in
      *[!\\\\]*) break ;;
      *) __loom_backslash_length=$(( __loom_backslash_length + 1024 )) ;;
    esac
  done
  while (( __loom_backslash_length < __loom_output_length )); do
    __loom_character="\${__loom_value:__loom_output_length - __loom_backslash_length - 1:1}"
    [[ "$__loom_character" == '\\' ]] || break
    __loom_backslash_length=$(( __loom_backslash_length + 1 ))
  done
  # Preserve the first separator when an odd backslash run escapes it.
  if (( __loom_suffix_length > 0 && __loom_backslash_length % 2 == 1 )); then
    __loom_suffix_length=$(( __loom_suffix_length - 1 ))
    __loom_backslash_length=0
  fi
  __loom_output_length=$(( \${#__loom_value} - __loom_suffix_length ))
  __loom_value="\${__loom_value:0:__loom_output_length}"
  # Bash 4.4-5.0 scalar prompt evaluation preserves an odd terminal backslash.
  if (( __loom_suffix_length == 0 && ((BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4) || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] == 0)) && __loom_backslash_length % 2 == 1 )); then
    __loom_value="$__loom_value\\\\"
  fi
  printf -v "$__loom_output_name" '%s' "$__loom_value"
}
__loom_restore_prompt_status() {
  return "$1"
}
__loom_update_user_debug_trap() {
  local __loom_debug_trap_spec="$1" __loom_unchanged_debug_trap_spec="$2"
  local __loom_debug_trap_command
  [[ "$__loom_debug_trap_spec" != "$__loom_unchanged_debug_trap_spec" ]] || return 0
  [[ "$__loom_debug_trap_spec" != "trap -- '__loom_osc133_preexec' DEBUG" ]] || return 0
  if [[ -z "$__loom_debug_trap_spec" ]]; then
    __loom_user_debug_trap=""
    unset __loom_chained_debug_trap
    return 0
  fi
  __loom_debug_trap_command="\${__loom_debug_trap_spec#trap -- }"
  __loom_debug_trap_command="\${__loom_debug_trap_command% DEBUG}"
  eval "__loom_user_debug_trap=$__loom_debug_trap_command"
  unset __loom_chained_debug_trap
}
__loom_run_user_debug_trap() {
  if [[ -n "\${__loom_user_debug_trap:-}" ]]; then
    eval "$__loom_user_debug_trap" || true
  fi
}
__loom_adopt_outer_debug_trap() {
  local __loom_debug_trap_spec="\${__loom_outer_debug_trap_spec:-}"
  unset __loom_outer_debug_trap_spec
  __loom_update_user_debug_trap "$__loom_debug_trap_spec" "trap -- '__loom_osc133_preexec' DEBUG"
}
__loom_run_prompt_command_array() {
  local __loom_exit_code="\${__loom_prompt_status:-$?}" __loom_prompt_part __loom_prompt_index __loom_user_count
  local __loom_suffix_part
  local __loom_final_prompt_command
  local __loom_in_prompt_dispatch=1 __loom_dispatching_user_prompt_command=""
  unset __loom_prompt_status
  __loom_adopt_outer_debug_trap
  trap '__loom_osc133_preexec' DEBUG
  for __loom_prompt_part in "\${__loom_prompt_command_prefix[@]+"\${__loom_prompt_command_prefix[@]}"}"; do
    if (( __loom_exit_code == 0 )); then
      eval "$__loom_prompt_part"
    else
      __loom_restore_prompt_status "$__loom_exit_code" || eval "$__loom_prompt_part"
    fi
  done
  __loom_user_count=0
  for __loom_prompt_part in "\${__loom_prompt_command_array[@]+"\${__loom_prompt_command_array[@]}"}"; do
    __loom_user_count=$(( __loom_user_count + 1 ))
  done
  for (( __loom_prompt_index = 0; __loom_prompt_index + 1 < __loom_user_count; __loom_prompt_index++ )); do
    __loom_prompt_part="\${__loom_prompt_command_array[__loom_prompt_index]}"
    __loom_dispatching_user_prompt_command=1
    if (( __loom_exit_code == 0 )); then
      eval "$__loom_prompt_part"
    else
      __loom_restore_prompt_status "$__loom_exit_code" || eval "$__loom_prompt_part"
    fi
    __loom_dispatching_user_prompt_command=""
  done
  if (( __loom_user_count > 0 )); then
    __loom_prompt_part="\${__loom_prompt_command_array[__loom_user_count - 1]}"
    # Why: keep the final user hook and Loom suffixes in one status-preserving eval.
    __loom_final_prompt_command='eval "$__loom_prompt_part"'
    for __loom_suffix_part in "\${__loom_prompt_command_suffix[@]+"\${__loom_prompt_command_suffix[@]}"}"; do
      __loom_final_prompt_command+=$'\\n'"$__loom_suffix_part"
    done
    __loom_dispatching_user_prompt_command=1
    if (( __loom_exit_code == 0 )); then
      eval "$__loom_final_prompt_command"
    else
      __loom_restore_prompt_status "$__loom_exit_code" || eval "$__loom_final_prompt_command"
    fi
    __loom_dispatching_user_prompt_command=""
  else
    for __loom_prompt_part in "\${__loom_prompt_command_suffix[@]+"\${__loom_prompt_command_suffix[@]}"}"; do
      if (( __loom_exit_code == 0 )); then
        eval "$__loom_prompt_part"
      else
        __loom_restore_prompt_status "$__loom_exit_code" || eval "$__loom_prompt_part"
      fi
    done
  fi
  return "$__loom_exit_code"
}
__loom_finish_legacy_prompt_dispatch() {
  local __loom_suffix_part
  if [[ -n "\${__loom_in_prompt_command:-}" ]]; then
    for __loom_suffix_part in "\${__loom_prompt_command_suffix[@]+"\${__loom_prompt_command_suffix[@]}"}"; do
      eval "$__loom_suffix_part"
    done
  fi
}
__loom_normalize_prompt_command() {
  [[ -z "\${__loom_prompt_command_normalized:-}" ]] || return 0
  local __loom_prompt_part
  local -a __loom_normalized=()
  for __loom_prompt_part in "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}"; do
    __loom_normalize_prompt_command_part "$__loom_prompt_part" __loom_prompt_part
    [[ -n "$__loom_prompt_part" ]] && __loom_normalized+=("$__loom_prompt_part")
  done
  __loom_prompt_command_normalized=1
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND=("\${__loom_normalized[@]+"\${__loom_normalized[@]}"}")
  else
    __loom_prompt_command_array=("\${__loom_normalized[@]+"\${__loom_normalized[@]}"}")
    __loom_prompt_command_prefix=()
    __loom_prompt_command_suffix=()
    unset PROMPT_COMMAND
    # Why: PID scope distinguishes legacy prompt dispatch from ordinary user command text.
    __loom_prompt_status_variable="__loom_prompt_status_$$"
    __loom_prompt_status_capture_command="$__loom_prompt_status_variable=\\$?"
    __loom_prompt_status_value="\\\${$__loom_prompt_status_variable}"
    # Why: a changed DEBUG trap misses the capture command, and bash <= 4.3 reverts traps set in functions.
    PROMPT_COMMAND="$__loom_prompt_status_capture_command; __loom_in_legacy_prompt_wrapper=1; __loom_prompt_status=$__loom_prompt_status_value"'; __loom_prompt_had_functrace=""; if [[ -o functrace ]]; then __loom_prompt_had_functrace=1; set +T; fi; __loom_outer_debug_trap_spec="$(trap -p DEBUG)"; [[ -z "$__loom_prompt_had_functrace" ]] || set -T; unset __loom_prompt_had_functrace; __loom_run_prompt_command_array; __loom_finish_legacy_prompt_dispatch; trap __loom_osc133_preexec DEBUG; unset __loom_in_legacy_prompt_wrapper'
  fi
}
__loom_prepend_prompt_command() {
  local command="$1"
  __loom_normalize_prompt_command
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND=("$command" "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}")
  else
    __loom_prompt_command_prefix=("$command" "\${__loom_prompt_command_prefix[@]+"\${__loom_prompt_command_prefix[@]}"}")
  fi
}
__loom_append_prompt_command() {
  local command="$1"
  __loom_normalize_prompt_command
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND+=("$command")
  else
    __loom_prompt_command_suffix+=("$command")
  fi
}`
