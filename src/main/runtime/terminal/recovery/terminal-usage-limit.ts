import type { AgentStatusIpcPayload } from '../../../../shared/agent-status/contracts/agent-status-ipc-payload'
import { usageLimitResetsAt } from '../../../../shared/agent-session/failures/agent-session-usage-limit'
import { antigravityQuotaFailure } from '../../../acp/acp-dialects/antigravity-quota-notice'
import {
  claudePooledUsageLimit,
  claudeStopFailureFact
} from '../../../claude/structured/journal/claude-usage-limits'
import { codexUsageLimitResetFromText } from '../../../codex/structured/catalog/codex-usage-limits'
import type { TerminalAdapterLimitMatch } from '../../orchestration/workers/turn-stops/terminal-request-error'

export function classifyTerminalUsageLimit(
  row: AgentStatusIpcPayload,
  now: number
): TerminalAdapterLimitMatch | null {
  const failure = row.mainAgent?.failure
  const at = row.mainAgent?.stateStartedAt ?? now
  if (row.agentType === 'codex' && failure?.error === 'usage_limit_exceeded') {
    const resetsAt =
      usageLimitResetsAt(failure.resetsAt, now) ??
      codexUsageLimitResetFromText(failure.message ?? '', at)
    return { provider: 'codex', label: 'Codex', limit: resetsAt === undefined ? {} : { resetsAt } }
  }
  if (
    row.agentType === 'claude' &&
    failure?.error === 'rate_limit' &&
    !claudePooledUsageLimit(failure.message ?? '', at)
  ) {
    const fact = claudeStopFailureFact(failure, at)
    if (fact?.kind === 'usageLimitReached') {
      return { provider: 'claude', label: 'Claude', limit: fact.usageLimit ?? {} }
    }
  }
  if (row.agentType === 'antigravity' && row.mainAgent?.outcome === 'failure' && failure?.message) {
    const quota = antigravityQuotaFailure(failure.message, at)
    if (quota) {
      return { provider: 'antigravity', label: 'Antigravity', limit: quota.usageLimit ?? {} }
    }
  }
  return null
}
