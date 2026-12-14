import type { CommandSpec } from '../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

export const AGENT_HOOK_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['agent', 'hooks', 'prepare-codex'],
    summary: "Prepare a WSL pane's Loom-managed Codex home before a shell launch",
    usage: 'loom agent hooks prepare-codex',
    allowedFlags: [...LOCAL_COMMAND_FLAGS]
  },
  {
    path: ['agent', 'hooks', 'status'],
    summary: 'Show whether Loom-managed agent status hooks are enabled',
    usage: 'loom agent hooks status [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['loom agent hooks status', 'loom agent hooks status --json']
  },
  {
    path: ['agent', 'hooks', 'off'],
    summary: 'Disable Loom-managed agent status hooks and remove local hook entries',
    usage: 'loom agent hooks off [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['loom agent hooks off']
  },
  {
    path: ['agent', 'hooks', 'on'],
    summary: 'Enable Loom-managed agent status hooks',
    usage: 'loom agent hooks on [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['loom agent hooks on']
  }
]
