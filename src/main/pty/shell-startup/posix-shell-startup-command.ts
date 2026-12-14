import { basename, win32 as pathWin32 } from 'node:path'

export const POSIX_SHELL_STARTUP_COMMAND_ENV = 'LOOM_POSIX_SHELL_STARTUP_COMMAND'

export function supportsPosixShellStartupCommand(shellPath: string): boolean {
  const shellName = pathWin32.basename(basename(shellPath)).toLowerCase()
  return shellName === 'bash' || shellName === 'zsh' || shellName === 'fish'
}

export function getBashStartupCommandPromptBlock(): string {
  return `if [[ \${${POSIX_SHELL_STARTUP_COMMAND_ENV}+present} == present ]]; then
  __loom_remove_startup_command_prompt_hook() {
    local __loom_item
    local -a __loom_remaining=()
    if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
      for __loom_item in "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}"; do
        [[ "$__loom_item" == "__loom_run_startup_command" ]] || __loom_remaining+=("$__loom_item")
      done
      PROMPT_COMMAND=("\${__loom_remaining[@]+"\${__loom_remaining[@]}"}")
    else
      for __loom_item in "\${__loom_prompt_command_suffix[@]+"\${__loom_prompt_command_suffix[@]}"}"; do
        [[ "$__loom_item" == "__loom_run_startup_command" ]] || __loom_remaining+=("$__loom_item")
      done
      __loom_prompt_command_suffix=("\${__loom_remaining[@]+"\${__loom_remaining[@]}"}")
    fi
  }
  __loom_run_startup_command() {
    __loom_in_startup_command=1
    local __loom_command="$${POSIX_SHELL_STARTUP_COMMAND_ENV}" __loom_status
    unset ${POSIX_SHELL_STARTUP_COMMAND_ENV}
    __loom_remove_startup_command_prompt_hook
    unset -f __loom_remove_startup_command_prompt_hook
    builtin history -s "$__loom_command" 2>/dev/null || true
    builtin printf '%s\n' "$__loom_command"
    __loom_in_command=1
    builtin printf "\\033]133;C\\007"
    eval "$__loom_command"
    __loom_status=$?
    builtin printf "\\033]133;D;%s\\007" "$__loom_status"
    unset -f __loom_run_startup_command
    # Why last: functrace runs DEBUG before every statement here, and only the flag keeps it from emitting C.
    unset __loom_in_command __loom_in_startup_command
  }
  __loom_append_prompt_command "__loom_run_startup_command"
fi`
}
