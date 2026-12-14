// Stock zshrc can replace line-init after user config clears the prompt-hook array.
export const ZSH_DEFERRED_LINE_INIT_BLOCK = `__loom_deferred_line_init() {
  builtin emulate -L zsh
  if [[ "\${CONTEXT-}" != start ]]; then
    (( \${+widgets[__loom_saved_line_init]} )) && zle __loom_saved_line_init "$@"
    return 0
  fi
  (( \${+functions[__loom_deferred_init]} )) || return 0
  local __loom_direct_line_init=0
  [[ "\${widgets[zle-line-init]:-}" == user:__loom_deferred_line_init ]] && __loom_direct_line_init=1
  __loom_deferred_init
  if (( __loom_direct_line_init && \${+widgets[zle-line-init]} )); then
    zle zle-line-init "$@"
  elif [[ "\${widgets[zle-line-init]:-}" == user:__loom_prompt_mark ]]; then
    local __loom_prev_line_init_fn=""
    __loom_prompt_mark "$@"
  fi
}
# Run after user prompt hooks without copying their function metadata.
__loom_deferred_sched_init() {
  local __loom_prompt_status=$?
  builtin emulate -L zsh
  (( \${+functions[__loom_deferred_init]} )) && __loom_deferred_init
  builtin unset __loom_deferred_sched_armed
  (( \${+functions[__loom_deferred_sched_init]} )) && builtin unfunction __loom_deferred_sched_init
  return $__loom_prompt_status
}
__loom_arm_deferred_line_init() {
  builtin emulate -L zsh
  if [[ "\${widgets[zle-line-init]:-}" != user:__loom_deferred_line_init ]]; then
    if (( \${+widgets[zle-line-init]} )); then
      zle -A zle-line-init __loom_saved_line_init
    fi
    zle -N zle-line-init __loom_deferred_line_init
  fi
  if (( ! $+__loom_deferred_sched_armed )) && builtin zmodload -F zsh/sched b:sched 2>/dev/null; then
    builtin sched +0 __loom_deferred_sched_init && builtin typeset -g __loom_deferred_sched_armed=1
  fi
}`

// Restore the prior widget before the readiness hook captures it.
export const ZSH_DEFERRED_LINE_INIT_RETIRE_BLOCK = `  if (( \${+widgets[__loom_saved_line_init]} )); then
    if [[ "\${widgets[zle-line-init]:-}" == user:__loom_deferred_line_init ]]; then
      zle -A __loom_saved_line_init zle-line-init
    fi
    zle -D __loom_saved_line_init
  elif [[ "\${widgets[zle-line-init]:-}" == user:__loom_deferred_line_init ]]; then
    zle -D zle-line-init
  fi`

// Why: plugins can copy a call to line-init into their own body; its guard makes it inert after startup.
export const ZSH_DEFERRED_LINE_INIT_CLEANUP_BLOCK = `  if (( ! $+__loom_deferred_sched_armed && \${+functions[__loom_deferred_sched_init]} )); then
    builtin unfunction __loom_deferred_sched_init
  fi`
