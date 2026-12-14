import { BASH_CWD_REPORT_BLOCK } from '../../pty/shell-startup/shell-cwd-report'
/** Bash has one --rcfile wrapper, so login startup, OSC hooks and readiness share this file. */
import { BASH_PROMPT_COMMAND_COMPOSITION_BLOCK } from '../../pty/shell-startup/bash-prompt-command-composition'
import { LOOM_CLI_POSIX_PATH_RESTORE } from '../../../shared/shell/launch/loom-cli-shell-path'
import { MANAGED_DATA_ACCOUNT_POSIX_RESTORE } from '../../../shared/shell/launch/agents/managed-data-account-shell'
import { WSL_MANAGED_CLI_PATH_RESTORE } from '../../wsl/execution/wsl-managed-cli-path-restore'
import { getPosixOmpShellWrapper } from '../../pty/shell-startup/omp-shell-wrapper'
import { getPosixCodexShellLaunchPreflight } from '../../../shared/shell/launch/agents/codex-shell-function'
import { getPosixClaudeShellFunction } from '../../../shared/shell/launch/agents/claude-shell-function'
import { getBashStartupCommandPromptBlock } from '../../pty/shell-startup/posix-shell-startup-command'
import {
  BASH_FEATURE_CHANNEL_BLOCK,
  SHELL_STARTUP_IDENTITY_MARKER_BLOCK
} from '../../pty/shell-startup/shell-templates'
import { SHELL_READY_MARKER_ESCAPED } from './local-pty-shell-ready-marker'
import { POSIX_WSL_SHELL_EXIT_FUNCTION } from '../../../shared/shell/wsl/wsl-shell-exit-marker'

export function getBashShellReadyRcfileContent(): string {
  return `# Loom bash shell-ready wrapper
${BASH_FEATURE_CHANNEL_BLOCK}
${SHELL_STARTUP_IDENTITY_MARKER_BLOCK}
# Consume feature selection before startup files can inherit it into children.
__loom_ready_marker=""
__loom_has_feature ready && __loom_ready_marker=1
unset _loom_shell_features
unset -f __loom_has_feature
# WSL: a startup file that execs another shell (often zsh or fish) never reaches this wrapper's prompt
# marker, so a held startup command would wait for the host's timeout. Mark readiness just before such
# an exec, as the guest login script does for a shell without a wrapper. Redirection-only execs keep bash.
# Always returns 0: under extdebug a nonzero DEBUG return skips the command. The trap's first word is
# the function, because profile tools that chain the previous DEBUG trap often keep only that word.
__loom_exec_ready_guard() {
  # Hot path: runs for every startup-file command, so filter before any other work.
  case "$BASH_COMMAND" in exec[[:space:]]*|set[[:space:]]*|shopt[[:space:]]*|command[[:space:]]*|builtin[[:space:]]*) ;; *) return 0 ;; esac
  [[ -n "\${__loom_ready_marker:-}" ]] || return 0
  (( BASH_SUBSHELL == 0 )) || return 0
  local __loom_word __loom_name="" __loom_flags
  local -a __loom_words
  # Splits on the user's IFS; an exotic one such as IFS=: can hide an exec, which then falls back to
  # the host's bounded timeout.
  read -ra __loom_words <<<"$BASH_COMMAND"
  # command/builtin exec still replaces bash.
  while [[ "\${__loom_words[0]:-}" == command || "\${__loom_words[0]:-}" == builtin ]]; do
    __loom_words=("\${__loom_words[@]:1}")
  done
  case "\${__loom_words[0]:-}" in
    exec)
      __loom_word="\${__loom_words[1]:-}"
      # Redirection-only execs keep bash: exec 3>f, exec 200>f, exec {fd}>f, exec >log.
      case "$__loom_word" in ''|'<'*|'>'*|'&'*|'{'*) return 0 ;; esac
      local __loom_digits="\${__loom_word%%[!0-9]*}"
      if [[ -n "$__loom_digits" ]]; then
        case "\${__loom_word#"$__loom_digits"}" in '<'*|'>'*) return 0 ;; esac
      fi
      __loom_ready_marker=""
      printf "${SHELL_READY_MARKER_ESCAPED}"
      ;;
    set)
      # The user's own functrace must survive cleanup. Only option words before the first operand
      # or -- count, so set -- TERM is ignored while -eT and -o functrace are not.
      for __loom_word in "\${__loom_words[@]:1}"; do
        if [[ -n "$__loom_name" ]]; then
          [[ "$__loom_word" == functrace ]] && __loom_exec_guard_functrace=\${__loom_name#-}
          __loom_name=""
          continue
        fi
        case "$__loom_word" in
          --|-) break ;;
          -*|+*) ;;
          *) break ;;
        esac
        case "$__loom_word" in
          -*T*) __loom_exec_guard_functrace=1 ;;
          +*T*) __loom_exec_guard_functrace="" ;;
        esac
        case "$__loom_word" in
          -*o) __loom_name=1 ;;
          +*o) __loom_name=- ;;
        esac
      done
      ;;
    shopt)
      # shopt -so functrace / -uo functrace.
      __loom_flags=""
      for __loom_word in "\${__loom_words[@]:1}"; do
        case "$__loom_word" in
          -*) __loom_flags="$__loom_flags$__loom_word" ;;
          functrace)
            case "$__loom_flags" in
              *o*s*|*s*o*) __loom_exec_guard_functrace=1 ;;
              *o*u*|*u*o*) __loom_exec_guard_functrace="" ;;
            esac
            ;;
        esac
      done
      ;;
  esac
  return 0
}
# The guard costs a trap call per startup command, so arm it only when a startup file bash reads
# mentions exec (a builtin read, no fork). An exec only in a deeper file, such as one ~/.bashrc sources, is missed, and the host then
# releases the held command at its bounded timeout.
__loom_startup_file_mentions_exec() {
  local __loom_text=""
  [[ -r "$1" ]] || return 1
  IFS= read -r -d '' __loom_text <"$1"
  [[ "$__loom_text" == *exec[[:space:]]* ]]
}
__loom_exec_guard_armed=""
if [[ -n "$__loom_ready_marker" && -n "\${WSL_DISTRO_NAME:-}" ]]; then
  # /etc/profile sources /etc/profile.d/*.sh on most distros, and a login file often sources another
  # (.bash_profile sourcing .profile), so read all three. An unmatched glob stays literal and is skipped.
  for __loom_login_file in /etc/profile "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile" \\
    "$HOME/.bashrc" /etc/profile.d/*.sh; do
    __loom_startup_file_mentions_exec "$__loom_login_file" && __loom_exec_guard_armed=1 && break
  done
  if [[ -n "$__loom_exec_guard_armed" ]]; then
    __loom_exec_guard_functrace=""
    [[ -o functrace ]] && __loom_exec_guard_functrace=1
    # Commands in sourced startup files reach a DEBUG trap only under functrace.
    set -T
    # Pass $_ through: bash sets $_ to the trap command's last word, so profiles using . "$_" or cd "$_"
    # keep their value.
    trap '__loom_exec_ready_guard "$_"' DEBUG
  fi
  unset __loom_login_file
fi
unset -f __loom_startup_file_mentions_exec
[[ -f /etc/profile ]] && source /etc/profile
if [[ -f "$HOME/.bash_profile" ]]; then
  source "$HOME/.bash_profile"
elif [[ -f "$HOME/.bash_login" ]]; then
  source "$HOME/.bash_login"
elif [[ -f "$HOME/.profile" ]]; then
  source "$HOME/.profile"
fi
# Drop the exec guard before the user's own DEBUG trap is adopted below; a trap the user set replaced it.
if [[ -n "$__loom_exec_guard_armed" ]]; then
  # The literal is what trap -p prints for the guard, so arming it costs no command substitution.
  [[ "$(trap -p DEBUG)" == 'trap -- '\\''__loom_exec_ready_guard "$_"'\\'' DEBUG' ]] && trap - DEBUG
  [[ -n "$__loom_exec_guard_functrace" ]] || set +T
fi
# The guard stays defined: a profile tool may have chained the trap, and it is inert once marked.
unset __loom_exec_guard_armed __loom_exec_guard_functrace
# Older readline needs explicit bracketed paste so multiline prompts do not submit each newline.
[[ $- == *i* ]] && bind 'set enable-bracketed-paste on' 2>/dev/null
# Login profiles may already source .bashrc; sourcing it again would duplicate PATH, hooks and prompt setup.
__loom_restore_agent_teams_path() {
  [[ -n "\${LOOM_AGENT_TEAMS_SHIM_DIR:-}" ]] || return 0
  case "$PATH" in
    "\${LOOM_AGENT_TEAMS_SHIM_DIR}"|"\${LOOM_AGENT_TEAMS_SHIM_DIR}:"*) return 0 ;;
  esac
  export PATH="\${LOOM_AGENT_TEAMS_SHIM_DIR}:$PATH"
}
__loom_restore_agent_teams_path
${LOOM_CLI_POSIX_PATH_RESTORE}
${WSL_MANAGED_CLI_PATH_RESTORE}
# Restore Loom-managed config after user startup files may override it.
[[ -n "\${LOOM_OPENCODE_CONFIG_DIR:-}" ]] && export OPENCODE_CONFIG_DIR="\${LOOM_OPENCODE_CONFIG_DIR}"
${MANAGED_DATA_ACCOUNT_POSIX_RESTORE}
[[ -n "\${LOOM_MIMOCODE_CONFIG_DIR:-}" ]] && export MIMOCODE_CONFIG_DIR="\${LOOM_MIMOCODE_CONFIG_DIR}"
${getPosixOmpShellWrapper()}
# Profile scripts must not replace Loom's runtime CODEX_HOME.
[[ -n "\${LOOM_CODEX_HOME:-}" ]] && export CODEX_HOME="\${LOOM_CODEX_HOME}"
${getPosixCodexShellLaunchPreflight() + getPosixClaudeShellFunction()}
${BASH_CWD_REPORT_BLOCK}
# OSC 133 C/D clears agent status after interrupted CLIs exit without sending Stop/SessionEnd hooks.
__loom_initializing_wrapper=1
__loom_osc133_precmd() {
  local exit_code=$?
  __loom_in_prompt_command=1
  __loom_osc133_cwd_report
  # An interrupt skips the startup hook's own cleanup.
  unset __loom_in_startup_command
  if [[ -n "\${__loom_in_command:-}" ]]; then
    printf "\\033]133;D;%s\\007" "$exit_code"
    unset __loom_in_command
  fi
  printf "\\033]133;A\\007"
  return "$exit_code"
}
__loom_osc133_prompt_done() {
  # functrace runs DEBUG inside the adoption helpers; keep the prompt flag set so they cannot emit C.
  __loom_adopt_outer_debug_trap
  unset __loom_in_prompt_command
  trap '__loom_osc133_preexec' DEBUG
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
          '(( __loom_exit_code == 0 ))'|'__loom_restore_prompt_status "$__loom_exit_code"'|'eval "$__loom_prompt_part"'|'eval "$__loom_final_prompt_command"'|__loom_dispatching_user_prompt_command=*|__loom_osc133_precmd|__loom_osc133_prompt_done|__loom_prompt_mark) return 0 ;;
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
  case "\${FUNCNAME[1]:-}" in __loom_osc133_*|__loom_prompt_mark|__loom_restore_prompt_status) return 0 ;; esac
  case "$BASH_COMMAND" in __loom_osc133_precmd|__loom_osc133_prompt_done|__loom_prompt_mark) return 0 ;; esac
  __loom_run_user_debug_trap
  [[ -z "\${__loom_in_prompt_command:-}" ]] || return 0
  [[ -z "\${__loom_in_command:-}" ]] || return 0
  # The startup hook publishes its own command start after echoing the submitted line.
  case "$BASH_COMMAND" in __loom_run_startup_command|__loom_in_startup_command=1) return 0 ;; esac
  [[ -z "\${__loom_in_startup_command:-}" ]] || return 0
  # functrace subshells (e.g. PS0 $(...)) inherit this trap but cannot set __loom_in_command here.
  (( BASH_SUBSHELL == 0 )) || return 0
  # DEBUG runs per simple command; chained traps may reenter for the same foreground command.
  printf "\\033]133;C\\007"
  __loom_in_command=1
}
${BASH_PROMPT_COMMAND_COMPOSITION_BLOCK}
# Capture $? before the user's PROMPT_COMMAND chain mutates it.
__loom_prepend_prompt_command "__loom_osc133_precmd"
# Mark readiness after user prompt setup without rerunning startup files.
if [[ -n "$__loom_ready_marker" ]]; then
  # Once: the host strips only the first marker, so later ones would reach the terminal.
  __loom_prompt_mark() {
    [[ -n "\${__loom_ready_marker:-}" ]] || return 0
    __loom_ready_marker=""
    printf "${SHELL_READY_MARKER_ESCAPED}"
  }
  __loom_append_prompt_command "__loom_prompt_mark"
fi
__loom_append_prompt_command '__loom_in_debug_capture=1; __loom_prompt_had_functrace=""; if [[ -o functrace ]]; then __loom_prompt_had_functrace=1; set +T; fi; __loom_outer_debug_trap_spec="$(trap -p DEBUG)"; [[ -z "$__loom_prompt_had_functrace" ]] || set -T; unset __loom_prompt_had_functrace __loom_in_debug_capture'
__loom_append_prompt_command "__loom_osc133_prompt_done"
${getBashStartupCommandPromptBlock()}
# WSL: \`exit\` reports its status so the host can tell the shell's own exit from the distro
# stopping. Ctrl-D, signals and a terminate never run it. A user's own \`exit\` function or alias stays.
if [[ -n "\${WSL_DISTRO_NAME:-}" ]] && ! declare -F exit >/dev/null && ! alias exit >/dev/null 2>&1; then
${POSIX_WSL_SHELL_EXIT_FUNCTION}
  function exit { __loom_wsl_exit "$@"; }
fi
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
# Arm DEBUG after wrapper setup to avoid fake foreground C/D events before the first prompt.
__loom_initial_prompt=1
trap '__loom_osc133_preexec' DEBUG
unset __loom_initializing_wrapper
`
}
