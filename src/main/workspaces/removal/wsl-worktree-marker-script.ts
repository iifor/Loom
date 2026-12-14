import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { RemoveLocalWorktreeMarkerOptions } from './local-worktree-filesystem'

const PARSE_LOOM_GITDIR_LINE = [
  'loom_line=$(LC_ALL=C head -n 1 ./.git)',
  'loom_line="${loom_line%"${loom_line##*[![:space:]]}"}"',
  'case "$loom_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) loom_gitdir=${loom_line#*:}; loom_gitdir="${loom_gitdir#"${loom_gitdir%%[![:space:]]*}"}" ;; *) loom_gitdir="" ;; esac'
].join(' && ')

const VERIFY_MARKER_BATCH_AND_RM = quotePosixShell(
  [
    'loom_t=$1; loom_rm=$2; loom_mid=$3; loom_sgd=$4; shift 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$loom_t" 2>/dev/null)" = "$loom_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$loom_rm" ] || exit 4;',
    "if loom_m=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$loom_m\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac;",
    '[ "${loom_m#*#}" = "$loom_mid" ] || exit 4;',
    'loom_line=$(LC_ALL=C head -n 1 ./.git) || exit 4;',
    'loom_line="${loom_line%"${loom_line##*[![:space:]]}"}";',
    'case "$loom_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) loom_gd=${loom_line#*:}; loom_gd="${loom_gd#"${loom_gd%%[![:space:]]*}"}" ;; *) loom_gd="" ;; esac;',
    '[ "$loom_gd" = "$loom_sgd" ] || exit 4;',
    'LC_ALL=C exec rm -rf -- "$@";',
    "else case \"$loom_m\" in *': No such file or directory'|*': Not a directory') exit 0 ;; *) printf '%s\\n' \"$loom_m\" >&2; exit 1 ;; esac; fi"
  ].join(' ')
)

const VERIFY_MARKERLESS_BATCH_AND_RM = quotePosixShell(
  [
    'loom_t=$1; loom_rm=$2; shift 2;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$loom_t" 2>/dev/null)" = "$loom_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$loom_rm" ] || exit 4;',
    "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;",
    'LC_ALL=C exec rm -rf -- "$@"'
  ].join(' ')
)

// Pin the sweep to a subshell cwd verified against loom_root_meta, re-verify before each rm batch, and exit the subshell before rmdir (#16463).
export function buildWslMarkerLastScript(
  target: string,
  {
    expectedMarker,
    forbidAnyMarker = false,
    expectedRoot,
    requireMarker = false
  }: RemoveLocalWorktreeMarkerOptions
): string {
  const expectedClause = forbidAnyMarker
    ? ' || true'
    : expectedMarker !== undefined
      ? ` || [ "$loom_gitdir#$loom_marker_ino" != ${quotePosixShell(expectedMarker)} ]`
      : ''
  const expectedRootClause =
    expectedRoot !== undefined
      ? `if [ "\${loom_root_meta#*#}" != ${quotePosixShell(expectedRoot)} ]; then exit 4; fi;`
      : ''
  const markerlessBranch = requireMarker
    ? "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;"
    : [
        "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi &&",
        `loom_find_status=0; LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKERLESS_BATCH_AND_RM} sh "$loom_target" "$loom_root_meta" {} + || loom_find_status=$?;`,
        'loom_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$loom_target") || exit $? &&',
        'case "$loom_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
        'if [ "$loom_cur_root" != "$loom_root_meta" ]; then exit 4; fi &&',
        "if loom_after=$(LC_ALL=C stat -c '%F' -- ./.git 2>&1); then exit 4;",
        'else case "$loom_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$loom_find_status" -ne 0 ]; then exit "$loom_find_status"; fi ;; *) printf \'%s\\n\' "$loom_after" >&2; exit 1 ;; esac; fi;'
      ].join(' ')
  return [
    `loom_target=${target};`,
    'loom_root_meta=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$loom_target") || exit $?;',
    'case "$loom_root_meta" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    expectedRootClause,
    '( cd -P -- "$loom_target" || exit $?;',
    "loom_pwd_meta=$(LC_ALL=C stat -c '%F#%d:%i' -- .) || exit $?;",
    'if [ "$loom_pwd_meta" != "$loom_root_meta" ]; then exit 4; fi;',
    "if loom_meta=$(LC_ALL=C stat -c '%F#%d:%i#%i' -- ./.git 2>&1); then loom_has_git=1;",
    "else case \"$loom_meta\" in *': No such file or directory'|*': Not a directory') loom_has_git=0 ;; *) printf '%s\\n' \"$loom_meta\" >&2; exit 1 ;; esac; fi;",
    'if [ "$loom_has_git" = 1 ]; then',
    "case \"$loom_meta\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'loom_rest=${loom_meta#*#} && loom_marker_id=${loom_rest%#*} && loom_marker_ino=${loom_rest#*#} &&',
    `${PARSE_LOOM_GITDIR_LINE} &&`,
    `if [ -z "$loom_gitdir" ]${expectedClause}; then exit 4; fi &&`,
    'loom_saved_gitdir=$loom_gitdir &&',
    `loom_find_status=0; if [ -n "$(LC_ALL=C find -P . -mindepth 1 -maxdepth 1 -name .git -print)" ]; then LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$loom_target" "$loom_root_meta" "$loom_marker_id" "$loom_saved_gitdir" {} + || loom_find_status=$?; else LC_ALL=C find -P . -mindepth 1 -maxdepth 1 \\( ! -iname .git -o ! -samefile ./.git \\) -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$loom_target" "$loom_root_meta" "$loom_marker_id" "$loom_saved_gitdir" {} + || loom_find_status=$?; fi;`,
    'loom_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$loom_target") || exit $? &&',
    'case "$loom_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
    'if [ "$loom_cur_root" != "$loom_root_meta" ]; then exit 4; fi &&',
    "if loom_after=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$loom_after\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'if [ "${loom_after#*#}" != "$loom_marker_id" ]; then exit 4; fi &&',
    `${PARSE_LOOM_GITDIR_LINE} &&`,
    'if [ "$loom_gitdir" != "$loom_saved_gitdir" ]; then exit 4; fi &&',
    'if [ "$loom_find_status" -ne 0 ]; then exit "$loom_find_status"; fi &&',
    'LC_ALL=C rm -f -- ./.git;',
    'else case "$loom_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$loom_find_status" -ne 0 ]; then exit "$loom_find_status"; fi ;; *) printf \'%s\\n\' "$loom_after" >&2; exit 1 ;; esac; fi;',
    'else',
    markerlessBranch,
    'fi ) || exit $?;',
    'loom_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$loom_target") || exit $?;',
    'case "$loom_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    'if [ "$loom_cur_root" != "$loom_root_meta" ]; then exit 4; fi;',
    'if ! LC_ALL=C rmdir -- "$loom_target"; then',
    'if LC_ALL=C stat -c \'%F\' -- "$loom_target/.git" >/dev/null 2>&1; then exit 4; fi;',
    'loom_after_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$loom_target" 2>/dev/null || true);',
    'if [ -n "$loom_after_root" ] && [ "$loom_after_root" != "$loom_root_meta" ]; then exit 4; fi;',
    'if [ -n "$(LC_ALL=C ls -A -- "$loom_target" 2>/dev/null)" ]; then exit 5; fi;',
    'exit 1;',
    'fi'
  ]
    .filter(Boolean)
    .join(' ')
}
