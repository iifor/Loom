// How a command server's saved env reaches a WSL guest without touching argv or shell history:
// `loom mcp env` (the Windows CLI, run over interop) prints it as NUL-separated KEY=VALUE pairs and
// an end record, and a guest-side bash wrapper reads them into its environment and execs the real
// command there. Both ends of the format live here.

/** The last record: a wrapper that never reads it got a partial or failed answer and runs nothing. */
export const MCP_ENV_END = 'LOOM_MCP_ENV_END'

/** `env` as `loom mcp env` prints it. Saved values never hold NUL (the host list refuses one). */
export function encodeMcpEnvPairs(env: Readonly<Record<string, string>>): string {
  return [...Object.entries(env).map(([key, value]) => `${key}=${value}`), MCP_ENV_END]
    .map((record) => `${record}\0`)
    .join('')
}

/**
 * The guest wrapper, run as `bash -c <script> loom-mcp-env <launcher> <id> <agent> <workspace>
 * <command> <args…>` (workspace empty for none, which the launch chose the server by). It has no single quote or newline, so every shell
 * and config format carries it as one literal string.
 */
export const MCP_ENV_WRAPPER_SCRIPT = [
  // The pairs are collected first and exported only after the end record, so a saved name that
  // matches one of the wrapper's own variables can't change how it reads the rest. The fetch reads
  // no stdin: that is the agent's request pipe, which belongs to the server it execs.
  // An inherited SHELLOPTS=xtrace would trace the saved values onto stderr.
  'set +x',
  '__loom_l=$1 __loom_i=$2 __loom_a=$3 __loom_w=$4',
  'shift 4',
  '__loom_e=0 __loom_pairs=() __loom_ws=(--outside-workspace)',
  '[ -z "$__loom_w" ] || __loom_ws=(--workspace "$__loom_w")',
  `while IFS= read -r -d "" __loom_p; do if [ "$__loom_p" = ${MCP_ENV_END} ]; then __loom_e=1; else __loom_pairs+=("$__loom_p"); fi; done < <("$__loom_l" mcp env "$__loom_i" --agent "$__loom_a" "\${__loom_ws[@]}" </dev/null)`,
  '[ "$__loom_e" = 1 ] || { echo "Loom could not read this MCP server environment." >&2; exit 1; }',
  '[ "${#__loom_pairs[@]}" = 0 ] || export "${__loom_pairs[@]}"',
  'exec "$@"'
].join('; ')

/** The guest command that starts `server` with the env `loom mcp env` reads from this Loom. */
export function mcpEnvWrapperCommand(
  launch: { launcher: string; id: string; agent: string; workspaceId: string | null },
  server: { command: string; args: readonly string[] }
): { command: string; args: string[] } {
  return {
    command: 'bash',
    args: [
      '-c',
      MCP_ENV_WRAPPER_SCRIPT,
      'loom-mcp-env',
      launch.launcher,
      launch.id,
      launch.agent,
      launch.workspaceId ?? '',
      server.command,
      ...server.args
    ]
  }
}
