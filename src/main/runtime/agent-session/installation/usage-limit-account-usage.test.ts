import { describe, expect, it } from 'vitest'
import {
  cancelAgentSessionUsageLimitContinue,
  clearAgentSessionUsageLimitContinue
} from '../../../../shared/agent-session/lifecycle/stopping/agent-session-usage-limit-continue'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionStatusSummary } from '../../../../shared/agent-session/agent-session-wire'
import { structuredStatusSummariesEqual } from '../../../native-chat/agent-session-wire/observations/structured-agent-session-status-summary-equality'
const NOW = 1_700_000_000_000

describe('clearAgentSessionUsageLimitContinue', () => {
  it('clears a matching cancel (including switched cuts whose resetsAt shifted) and leaves other turns untouched', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture only exercises usageLimitContinueCancel on AgentSessionRecord.
    const base = { sessionId: 's1', updatedAt: 1 } as AgentSessionRecord
    const cut = { turnItemId: 'turn-1', resetsAt: NOW + 60_000 }
    const cancelled = cancelAgentSessionUsageLimitContinue(base, cut)
    expect(cancelled.usageLimitContinueCancel).toEqual(cut)

    const unchanged = clearAgentSessionUsageLimitContinue(cancelled, {
      turnItemId: 'turn-2',
      resetsAt: cut.resetsAt
    })
    expect(unchanged).toBe(cancelled)

    const rearmed = clearAgentSessionUsageLimitContinue(cancelled, cut)
    expect(rearmed.usageLimitContinueCancel).toBeUndefined()

    const rearmedSwitched = clearAgentSessionUsageLimitContinue(cancelled, {
      turnItemId: 'turn-1',
      resetsAt: NOW + 120_000
    })
    expect(rearmedSwitched.usageLimitContinueCancel).toBeUndefined()
  })
})

describe('structuredStatusSummariesEqual', () => {
  it('detects switchResetAt changes so projected switch times reach the renderer', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal fixture exercising only usageLimitContinue equality.
    const base = {
      sessionId: 's1',
      usageLimitContinue: { turnItemId: 'turn-1', resetsAt: NOW + 3_600_000, state: 'scheduled' }
    } as AgentSessionStatusSummary
    const withSwitch: AgentSessionStatusSummary = {
      ...base,
      usageLimitContinue: {
        turnItemId: 'turn-1',
        resetsAt: NOW + 3_600_000,
        state: 'scheduled',
        switchResetAt: NOW + 1_200_000
      }
    }
    expect(structuredStatusSummariesEqual(base, withSwitch)).toBe(false)
    expect(structuredStatusSummariesEqual(withSwitch, { ...withSwitch })).toBe(true)
  })
})
