import { POSIX_WSL_SHELL_EXIT_FUNCTION } from '../../../shared/shell/wsl/wsl-shell-exit-marker'
/**
 * A WSL bridge sh/dash/ash pane's ENV file (read once, by interactive shells only, after the login
 * profile). It first hands ENV back to the user's own value, so children see theirs, and sources it.
 * Then, inside WSL, it prefixes PS1 with the folder report; dash has no prompt hook, so the report
 * runs in a command substitution and re-encodes $PWD byte by byte every prompt. bash and busybox
 * ash (fancy prompt, on in Alpine's and Debian's builds) get it inside \\[ \\] so the invisible bytes
 * do not count toward the prompt's width; dash has no line editor to miscount, and would print \\[.
 */
export const SH_WSL_ENV_FILE = `# Loom WSL bridge sh ENV: restore the user's ENV, then report the folder (OSC 7) at each prompt.
if [ -n "\${LOOM_WSL_USER_ENV:-}" ]; then
  ENV=$LOOM_WSL_USER_ENV
  unset LOOM_WSL_USER_ENV
  # The shell expands ENV's value before reading it; a here-document does the same without
  # parsing the user's quotes as shell syntax.
  eval "IFS= read -r __loom_user_env <<__LOOM_USER_ENV_EOF
$ENV
__LOOM_USER_ENV_EOF
"
  if [ -r "$__loom_user_env" ]; then
    . "$__loom_user_env"
  fi
  unset __loom_user_env
else
  unset ENV LOOM_WSL_USER_ENV
fi
if [ -n "\${WSL_DISTRO_NAME:-}" ]; then
  __loom_wsl_cwd_report() {
    LC_ALL=C
    __loom_p=$PWD
    __loom_e=
    while [ -n "$__loom_p" ]; do
      __loom_r=\${__loom_p#?}
      __loom_c=\${__loom_p%"$__loom_r"}
      __loom_p=$__loom_r
      case $__loom_c in
        [A-Za-z0-9/._~-]) __loom_e=$__loom_e$__loom_c ;;
        *) __loom_e=$__loom_e$(printf '%%%02X' $(( $(printf '%d' "'$__loom_c") & 255 ))) ;;
      esac
    done
    printf '\\033]7;file://%s\\007' "$__loom_e"
  }
  case $PS1 in
    *__loom_wsl_cwd_report*) ;;
    *)
      if [ -n "\${BASH_VERSION:-}" ] || [ -n "\${BB_ASH_VERSION:-}" ]; then
        PS1='\\[$(__loom_wsl_cwd_report)\\]'"$PS1"
      else
        PS1='$(__loom_wsl_cwd_report)'"$PS1"
      fi
      ;;
  esac
  # \`exit\` reports its status (see the bash rcfile). Only bash has $BASH_SUBSHELL to skip a subshell's
  # exit; as sh it is in POSIX mode, where \`exit\` can't be a function, so an alias calls it.
  if [ -n "\${BASH_VERSION:-}" ] && ! alias exit >/dev/null 2>&1; then
${POSIX_WSL_SHELL_EXIT_FUNCTION.replace(/^/gm, '  ')}
    alias exit=__loom_wsl_exit
  fi
fi
`
