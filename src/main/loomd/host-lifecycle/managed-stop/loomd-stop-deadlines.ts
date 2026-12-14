// Keep imports dependency-free for short-lived stop-completion commands.
export const LOOMD_SHUTDOWN_DEADLINE_MS = 15_000
export const LOOMD_DAEMON_RETIREMENT_TIMEOUT_MS = 5_000
export const LOOMD_MANAGED_STOP_PREPARE_DEADLINE_MS = 2 * LOOMD_DAEMON_RETIREMENT_TIMEOUT_MS

export const LOOMD_STOP_COMPLETION_POLL_MS = 250
// Retirement precedes the shutdown deadline; budget for both plus polling slack.
export const LOOMD_STOP_COMPLETION_BUDGET_MS =
  LOOMD_MANAGED_STOP_PREPARE_DEADLINE_MS + LOOMD_SHUTDOWN_DEADLINE_MS + 5_000
export const LOOMD_STOP_COMPLETION_POLL_ATTEMPTS = Math.ceil(
  LOOMD_STOP_COMPLETION_BUDGET_MS / LOOMD_STOP_COMPLETION_POLL_MS
)
