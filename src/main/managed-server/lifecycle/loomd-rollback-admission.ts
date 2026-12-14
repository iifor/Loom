import type { LoomdTerminalCensus } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import type { LoomdRollbackResult } from '../install/loomd-remote-rollback'

export function rollbackLiveChatRefusal(
  census: LoomdTerminalCensus
): Extract<LoomdRollbackResult, { outcome: 'refused' }> | null {
  return (census.chatSessions ?? 0) > 0
    ? {
        outcome: 'refused',
        code: 'loomd_rollback_chats_running',
        reason: 'Close the chats running on this server before rolling it back.'
      }
    : null
}

export function rollbackRecountRefusal(
  census: LoomdTerminalCensus,
  requireOwnedFence: boolean
): LoomdRollbackResult | null {
  const chats = rollbackLiveChatRefusal(census)
  if (chats) {
    return chats
  }
  if (requireOwnedFence && (!census.admissionClosedUntil || census.chatSessions !== 0)) {
    return {
      outcome: 'refused',
      code: 'loomd_rollback_census_unavailable',
      reason:
        'Loom could not fence new launches and verify that the server has no running chats. Retry when the host answers.'
    }
  }
  const live = census.liveSessions
  if (live === 0) {
    return null
  }
  return {
    outcome: 'refused',
    code: live === null ? 'loomd_rollback_census_unavailable' : 'loomd_rollback_terminals_running',
    reason:
      live === null
        ? 'The server could not count its terminals and kept chats. Retry when it answers.'
        : 'A terminal or kept chat became active before the server could stop. Close it and retry.'
  }
}

export const ROLLBACK_STALE_COUNT: LoomdRollbackResult = {
  outcome: 'refused',
  code: 'loomd_rollback_census_unavailable',
  reason: 'The terminal count went stale before the server could be stopped. Retry the rollback.'
}
