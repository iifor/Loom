// Encode only on folder changes; re-send each prompt so a child shell's report cannot stick.
export const BASH_CWD_REPORT_BLOCK = `__loom_osc133_cwd_report() {
  if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" ]]; then
    # Virtual MSYS mounts need a native path probe; never publish them as Windows root folders.
    case "$PWD" in /[A-Za-z]|/[A-Za-z]/*|//*) ;; *) return 0 ;; esac
  fi
  if [[ "$PWD" != "\${__loom_cwd_reported-}" ]]; then
    __loom_cwd_reported=$PWD
    local LC_ALL=C __loom_e= __loom_c __loom_i
    for (( __loom_i = 0; __loom_i < \${#PWD}; __loom_i++ )); do
      __loom_c=\${PWD:__loom_i:1}
      case $__loom_c in
        [A-Za-z0-9/._~-]) __loom_e+=$__loom_c ;;
        *) builtin printf -v __loom_c '%d' "'$__loom_c"; builtin printf -v __loom_c '%%%02X' $(( __loom_c & 255 )); __loom_e+=$__loom_c ;;
      esac
    done
    if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" && "$__loom_e" != //* ]]; then
      __loom_e="/\${__loom_e:1:1}:/\${__loom_e:3}"
    fi
    __loom_cwd_encoded=$__loom_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__loom_cwd_encoded-}"
}`

export const ZSH_CWD_REPORT_BLOCK = `__loom_cwd_report() {
  builtin emulate -L zsh
  builtin setopt no_multibyte
  if [[ $PWD != \${__loom_cwd_reported-} ]]; then
    builtin typeset -g __loom_cwd_reported=$PWD
    local __loom_e= __loom_c __loom_i
    for (( __loom_i = 1; __loom_i <= $#PWD; __loom_i++ )); do
      __loom_c=$PWD[__loom_i]
      case $__loom_c in
        ([A-Za-z0-9/._~-]) __loom_e+=$__loom_c ;;
        (*) builtin printf -v __loom_c '%d' "'$__loom_c"; builtin printf -v __loom_c '%%%02X' $(( __loom_c & 255 )); __loom_e+=$__loom_c ;;
      esac
    done
    builtin typeset -g __loom_cwd_encoded=$__loom_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__loom_cwd_encoded-}"
}`
