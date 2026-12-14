/** Loom's Claude status hooks as a plugin folder, for a Claude whose config folder Loom never hooked. */
export const CLAUDE_HOOK_PLUGIN_DIR_ENV = 'LOOM_CLAUDE_HOOK_PLUGIN_DIR'

export const CLAUDE_HOOK_PLUGIN_NAME = 'loom-status-hooks'

// Base64 of the fixed `$ProgressPreference='SilentlyContinue'; ` lead every Loom -EncodedCommand hook starts with.
const LOOM_ENCODED_HOOK_LEAD =
  'JABQAHIAbwBnAHIAZQBzAHMAUAByAGUAZgBlAHIAZQBuAGMAZQA9ACcAUwBpAGwAZQBuAHQAbAB5AEMAbwBuAHQAaQBuAHUAZQAnADsA'

/** Matches any Loom-managed hook command in a settings file: script paths with either separator (JSON-escaped), the native .exe, encoded PowerShell. */
export const CLAUDE_MANAGED_HOOK_COMMAND_PATTERN = String.raw`\.loom.{1,2}agent-hooks|loom-agent-hook\.exe|-EncodedCommand ${LOOM_ENCODED_HOOK_LEAD}`
