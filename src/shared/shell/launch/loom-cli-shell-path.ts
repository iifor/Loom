// Login profiles can rebuild PATH; re-add Loom's CLI first and Loom's own agent copies last.
export const LOOM_CLI_POSIX_PATH_RESTORE = `if [ -n "\${LOOM_CLI_BIN_DIR:-}" ]; then
  case "\${PATH:-}" in
    "$LOOM_CLI_BIN_DIR"|"$LOOM_CLI_BIN_DIR":*) ;;
    *) export PATH="$LOOM_CLI_BIN_DIR\${PATH:+:$PATH}" ;;
  esac
fi
if [ -n "\${LOOM_MANAGED_AGENT_PATH:-}" ]; then
  case ":\${PATH:-}:" in
    *":$LOOM_MANAGED_AGENT_PATH:"*) ;;
    *) export PATH="\${PATH:+$PATH:}$LOOM_MANAGED_AGENT_PATH" ;;
  esac
fi`

// Fish equivalent of LOOM_CLI_POSIX_PATH_RESTORE; never uses bare fish_add_path (which mutates universal $fish_user_paths).
export const LOOM_CLI_FISH_PATH_RESTORE = `if set -q LOOM_CLI_BIN_DIR; and test -n "$LOOM_CLI_BIN_DIR"
  if not set -q PATH[1]; or test "x$PATH[1]" != "x$LOOM_CLI_BIN_DIR"
    set -l _loom_path_rest
    for _loom_path_entry in $PATH
      if test "x$_loom_path_entry" != "x$LOOM_CLI_BIN_DIR"
        set -a _loom_path_rest "$_loom_path_entry"
      end
    end
    set -gx PATH "$LOOM_CLI_BIN_DIR" $_loom_path_rest
  end
end
if set -q LOOM_MANAGED_AGENT_PATH
  for _loom_agent_dir in $LOOM_MANAGED_AGENT_PATH
    if test -n "$_loom_agent_dir"; and not contains -- "$_loom_agent_dir" $PATH
      set -gx PATH $PATH "$_loom_agent_dir"
    end
  end
end`
