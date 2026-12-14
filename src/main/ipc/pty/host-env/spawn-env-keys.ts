import { LOOM_AGENT_SESSION_ID_ENV } from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { CLAUDE_HOOK_PLUGIN_DIR_ENV } from '../../../../shared/agent-hook-listener/providers/claude/claude-hook-plugin'
import { LOOM_STRUCTURED_SESSION_ENV } from '../../../../shared/agent-launch/environment/structured-session-marker'
import {
  LOOM_SCRUB_SAFE_LAUNCH_ENV,
  LOOM_SCRUB_SAFE_PANE_ENV
} from '../../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'

export const AGENT_HOOK_RUNTIME_ENV_KEYS = [
  'LOOM_AGENT_HOOK_PORT',
  'LOOM_AGENT_HOOK_TOKEN',
  'LOOM_AGENT_HOOK_ENV',
  'LOOM_AGENT_HOOK_VERSION',
  'LOOM_AGENT_HOOK_TRANSPORT',
  'LOOM_AGENT_HOOK_ENDPOINT',
  CLAUDE_HOOK_PLUGIN_DIR_ENV,
  // Remove the reverted inherited path still present in older PTYs (#2778).
  'LOOM_CLAUDE_AGENT_STATUS_SETTINGS'
] as const

export const AGENT_PANE_HOOK_ENV_KEYS = [
  'LOOM_PANE_KEY',
  'LOOM_TAB_ID',
  'LOOM_WORKTREE_ID',
  'LOOM_AGENT_LAUNCH_TOKEN',
  LOOM_SCRUB_SAFE_PANE_ENV,
  LOOM_SCRUB_SAFE_LAUNCH_ENV,
  ...AGENT_HOOK_RUNTIME_ENV_KEYS
] as const

// Inherited structured-session IDs would make every pane claim the parent orchestration caller.
export const LOOM_AGENT_SESSION_CALLER_ENV_KEYS = [
  LOOM_AGENT_SESSION_ID_ENV,
  LOOM_STRUCTURED_SESSION_ENV
] as const
