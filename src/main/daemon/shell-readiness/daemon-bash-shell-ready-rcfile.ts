import { BASH_CWD_REPORT_BLOCK } from '../../pty/shell-startup/shell-cwd-report'
import { getPosixOmpShellWrapper } from '../../pty/shell-startup/omp-shell-wrapper'
import { LOOM_CLI_POSIX_PATH_RESTORE } from '../../../shared/shell/launch/loom-cli-shell-path'
import { MANAGED_DATA_ACCOUNT_POSIX_RESTORE } from '../../../shared/shell/launch/agents/managed-data-account-shell'
import { getPosixCodexShellLaunchPreflight } from '../../../shared/shell/launch/agents/codex-shell-function'
import { getPosixClaudeShellFunction } from '../../../shared/shell/launch/agents/claude-shell-function'
import { BASH_PROMPT_COMMAND_COMPOSITION_BLOCK } from '../../pty/shell-startup/bash-prompt-command-composition'
import {
  BASH_FEATURE_CHANNEL_BLOCK,
  SHELL_STARTUP_IDENTITY_MARKER_BLOCK
} from '../../pty/shell-startup/shell-templates'

export function getDaemonBashShellReadyRcfileContent(): string {
  return `# Loom daemon bash shell-ready wrapper
${BASH_FEATURE_CHANNEL_BLOCK}
${SHELL_STARTUP_IDENTITY_MARKER_BLOCK}
# Consume the feature channel before profiles so child processes cannot inherit the selection.
__loom_ready_marker=""
__loom_want_markers=""
__loom_has_feature ready && __loom_ready_marker=1
__loom_has_feature markers && __loom_want_markers=1
unset _loom_shell_features
unset -f __loom_has_feature
# A system bashrc may already run ble.sh; it never exports this state, so exported copies are inherited.
for __loom_ble_var in _ble_attached _ble_decode_bind_state; do
  [[ -n "\${!__loom_ble_var+set}" ]] || continue
  case "$(declare -p "$__loom_ble_var" 2>/dev/null)" in "declare -x"*) unset "$__loom_ble_var" ;; esac
done
unset __loom_ble_var
[[ -f /etc/profile ]] && source /etc/profile
if [[ -f "$HOME/.bash_profile" ]]; then
  source "$HOME/.bash_profile"
elif [[ -f "$HOME/.bash_login" ]]; then
  source "$HOME/.bash_login"
elif [[ -f "$HOME/.profile" ]]; then
  source "$HOME/.profile"
fi
# Force bracketed paste on older readline so multiline startup prompts remain one literal paste.
[[ $- == *i* ]] && bind 'set enable-bracketed-paste on' 2>/dev/null
__loom_restore_agent_teams_path() {
  [[ -n "\${LOOM_AGENT_TEAMS_SHIM_DIR:-}" ]] || return 0
  case "$PATH" in
    "\${LOOM_AGENT_TEAMS_SHIM_DIR}"|"\${LOOM_AGENT_TEAMS_SHIM_DIR}:"*) return 0 ;;
  esac
  export PATH="\${LOOM_AGENT_TEAMS_SHIM_DIR}:$PATH"
}
__loom_restore_agent_teams_path
${LOOM_CLI_POSIX_PATH_RESTORE}
# Restore the managed OpenCode config after user profiles may have replaced it.
[[ -n "\${LOOM_OPENCODE_CONFIG_DIR:-}" ]] && export OPENCODE_CONFIG_DIR="\${LOOM_OPENCODE_CONFIG_DIR}"
${MANAGED_DATA_ACCOUNT_POSIX_RESTORE}
[[ -n "\${LOOM_MIMOCODE_CONFIG_DIR:-}" ]] && export MIMOCODE_CONFIG_DIR="\${LOOM_MIMOCODE_CONFIG_DIR}"
${getPosixOmpShellWrapper()}
# Preserve the managed CODEX_HOME after user profiles.
[[ -n "\${LOOM_CODEX_HOME:-}" ]] && export CODEX_HOME="\${LOOM_CODEX_HOME}"
${getPosixCodexShellLaunchPreflight() + getPosixClaudeShellFunction()}
if [[ -n "$__loom_want_markers" || -n "$__loom_ready_marker" ]]; then
${BASH_CWD_REPORT_BLOCK}
# OSC 133 C/D clears stale agent status when a CLI exits without a stop hook.
__loom_initializing_wrapper=1
__loom_osc133_precmd() {
  local exit_code=$?
  __loom_in_prompt_command=1
  if [[ -n "\${__loom_restore_ready_ps1:-}" ]]; then
    PS1="\${PS1%'\\[\\e]777;loom-shell-ready\\a\\]'}"
    unset __loom_restore_ready_ps1
  fi
  __loom_osc133_cwd_report
  if [[ -n "\${__loom_in_command:-}" ]]; then
    printf "\\033]133;D;%s\\007" "$exit_code"
    unset __loom_in_command
  fi
  printf "\\033]133;A\\007"
  return "$exit_code"
}
__loom_osc133_preexec() {
  if [[ -n "\${__loom_prompt_status_capture_command:-}" && "$BASH_COMMAND" == "$__loom_prompt_status_capture_command" ]]; then
    unset __loom_initial_prompt
    __loom_in_legacy_prompt_wrapper=1
    return 0
  fi
  if [[ -n "\${__loom_initializing_wrapper:-}\${__loom_in_debug_capture:-}\${__loom_initial_prompt:-}\${__loom_in_prompt_dispatch:-}\${__loom_in_legacy_prompt_wrapper:-}\${__loom_in_prompt_command:-}" ]]; then
    [[ -z "\${__loom_initializing_wrapper:-}\${__loom_in_debug_capture:-}" ]] || return 0
    if [[ -n "\${__loom_initial_prompt:-}" && "$BASH_COMMAND" == "__loom_osc133_precmd" ]]; then
      unset __loom_initial_prompt; return 0
    fi
    if [[ -n "\${__loom_in_prompt_dispatch:-}" ]]; then
      [[ -n "\${__loom_dispatching_user_prompt_command:-}" ]] || return 0
      if [[ "\${FUNCNAME[1]:-}" == "__loom_run_prompt_command_array" ]]; then
        case "$BASH_COMMAND" in
          '(( __loom_exit_code == 0 ))'|'__loom_restore_prompt_status "$__loom_exit_code"'|'eval "$__loom_prompt_part"'|'eval "$__loom_final_prompt_command"'|__loom_dispatching_user_prompt_command=*|__loom_osc133_precmd|__loom_osc133_epilogue) return 0 ;;
        esac
      fi
    elif [[ "\${FUNCNAME[1]:-}" == "__loom_run_prompt_command_array" || "$BASH_COMMAND" == "__loom_run_prompt_command_array" ]]; then
      return 0
    fi
    [[ -z "\${__loom_in_legacy_prompt_wrapper:-}" || -n "\${__loom_dispatching_user_prompt_command:-}" ]] || return 0
    if [[ -n "\${__loom_in_prompt_command:-}" && "$BASH_COMMAND" == "__loom_in_debug_capture=1" ]]; then
      return 0
    fi
  fi
  case "\${FUNCNAME[1]:-}" in
    __loom_osc133_*|__loom_restore_prompt_status|__bp_*) return 0 ;;
  esac
  case "$BASH_COMMAND" in
    __loom_osc133_precmd|__loom_osc133_epilogue) return 0 ;;
    # The prefix is only special while bash-preexec prompt hooks run.
    __bp_*) [[ -n "\${__loom_in_prompt_command:-}" ]] && return 0 ;;
  esac
  __loom_run_user_debug_trap
  # Chain the framework trap captured before each prompt's lifecycle re-arm.
  if [[ -n "\${__loom_chained_debug_trap:-}" ]]; then
    eval "$__loom_chained_debug_trap" || true
  fi
  [[ -z "\${__loom_in_prompt_command:-}" ]] || return 0
  # Emit C once per foreground command, excluding prompt hooks and repeated chained-trap calls.
  [[ -z "\${__loom_in_command:-}" ]] || return 0
  # functrace subshells (e.g. PS0 $(...)) inherit this trap but cannot set __loom_in_command here.
  (( BASH_SUBSHELL == 0 )) || return 0
  printf "\\033]133;C\\007"
  __loom_in_command=1
}
# Adopt the latest user trap before reclaiming lifecycle ownership.
__loom_osc133_epilogue() {
  # functrace runs DEBUG inside the adoption helpers; keep the prompt flag set so they cannot emit C.
  __loom_adopt_outer_debug_trap
  unset __loom_in_prompt_command
  trap '__loom_osc133_preexec' DEBUG
  # Readline renders PS1 after entering raw mode; prompt hooks still run in cooked mode.
  if [[ -n "$__loom_ready_marker" ]]; then
    # Attached ble.sh (0.3+) discards Bash's own prompt output and owns the TTY, so print directly.
    if [[ -n "\${_ble_attached-}" ]]; then
      # Its first render runs this before the key decoder attaches; wait for a later prompt.
      if [[ "\${_ble_decode_bind_state:-none}" != none ]]; then
        printf "\\033]777;loom-shell-ready\\007"
        __loom_ready_marker=""
      fi
    else
      PS1="\${PS1-}"'\\[\\e]777;loom-shell-ready\\a\\]'
      __loom_restore_ready_ps1=1
      __loom_ready_marker=""
    fi
  fi
}
${BASH_PROMPT_COMMAND_COMPOSITION_BLOCK}
__loom_prepend_prompt_command "__loom_osc133_precmd"
__loom_append_prompt_command '__loom_in_debug_capture=1; __loom_prompt_had_functrace=""; if [[ -o functrace ]]; then __loom_prompt_had_functrace=1; set +T; fi; __loom_outer_debug_trap_spec="$(trap -p DEBUG)"; [[ -z "$__loom_prompt_had_functrace" ]] || set -T; unset __loom_prompt_had_functrace __loom_in_debug_capture'
__loom_append_prompt_command "__loom_osc133_epilogue"
__loom_had_functrace=""
[[ -o functrace ]] && __loom_had_functrace=1
set +T
__loom_debug_trap_spec="$(trap -p DEBUG)"
[[ -z "$__loom_had_functrace" ]] || set -T
if [[ -n "$__loom_debug_trap_spec" && "$__loom_debug_trap_spec" != "trap -- '__loom_osc133_preexec' DEBUG" ]]; then
  __loom_debug_trap_command="\${__loom_debug_trap_spec#trap -- }"
  __loom_debug_trap_command="\${__loom_debug_trap_command% DEBUG}"
  eval "__loom_user_debug_trap=$__loom_debug_trap_command"
fi
unset __loom_debug_trap_spec __loom_debug_trap_command __loom_had_functrace
unset -f __loom_normalize_prompt_command_part __loom_normalize_prompt_command __loom_prepend_prompt_command __loom_append_prompt_command
unset __loom_prompt_command_normalized
# Arm DEBUG after setup so rcfile commands cannot emit a fake lifecycle before the first prompt.
unset __loom_want_markers
__loom_initial_prompt=1
trap '__loom_osc133_preexec' DEBUG
unset __loom_initializing_wrapper
else
unset __loom_want_markers
fi
`
}
