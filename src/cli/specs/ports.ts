import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const PORTS_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['ports'],
    summary: 'List the listening ports Loom detected for a workspace',
    usage: 'loom ports [--worktree <selector>] [--all] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree', 'all'],
    notes: [
      'Defaults to the Loom workspace that contains the current directory.',
      'Scans the host the workspace runs on and lists the ports Loom tied to it, by process working directory (match=cwd) or command line (match=command).',
      '--all lists every listener found on that host, including other workspaces and processes Loom could not tie to one. A native folder workspace needs --all, because Loom does not tie ports to folders.',
      'url is the address the dev server printed in a Loom terminal; it is missing when Loom did not see one.'
    ],
    examples: [
      'loom ports',
      'loom ports --worktree branch:feature/login --json',
      'loom ports --all',
      "loom ports --json | jq -r '.result.ports[0].advertisedUrl'"
    ]
  }
]
