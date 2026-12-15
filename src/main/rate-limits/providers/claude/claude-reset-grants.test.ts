import { describe, expect, it } from 'vitest'
import {
  getClaudeResetOffers,
  type ClaudeResetGrant
} from '../../../../shared/agent-usage/rate-limits/claude-reset-grants'
const NOW = Date.parse('2026-12-06T12:00:00Z')
const EARLY = '2026-12-10T00:00:00Z'
const LATE = '2026-12-20T00:00:00Z'
const PAST = '2026-12-01T00:00:00Z'
describe('getClaudeResetOffers', () => {
  it('picks within a kind in server order unless nextGrantId matches, orders kinds like Claude Code, and filters expired/reset windows', () => {
    const mk = (
      id: string,
      kind: ClaudeResetGrant['kind'],
      clears: ClaudeResetGrant['clears'],
      resetsLeft = 1,
      endsAt = Date.parse(LATE)
    ): ClaudeResetGrant => ({ id, kind, resetsLeft, endsAt, clears })
    const grants: ClaudeResetGrant[] = [
      mk('g_late_first', 'session', ['five_hour']),
      mk('g_early_second', 'session', ['five_hour'], 2, Date.parse(EARLY)),
      mk('g_fable', 'fable', ['seven_day_overage_included']),
      mk('g_full', 'full', ['five_hour', 'seven_day']),
      mk('g_weekly', 'weekly', ['seven_day'])
    ]
    const fiveHr = { session: { usedPercent: 100 }, weekly: { usedPercent: 40 } }
    const offers = (u: Parameters<typeof getClaudeResetOffers>[0]) => getClaudeResetOffers(u, NOW)
    expect(
      offers({ ...fiveHr, claudeResetGrants: { grants, exhausted: ['five_hour'] } }).map((o) => [
        o.kind,
        o.grantId,
        o.resetsLeft
      ])
    ).toEqual([
      ['session', 'g_late_first', 3],
      ['full', 'g_full', 1]
    ])
    expect(
      offers({
        ...fiveHr,
        claudeResetGrants: { grants, exhausted: ['five_hour'], nextGrantId: 'g_early_second' }
      })[0]?.grantId
    ).toBe('g_early_second')
    expect(
      offers({
        session: { usedPercent: 10 },
        weekly: { usedPercent: 100 },
        claudeResetGrants: { grants, exhausted: ['seven_day'] }
      }).map((o) => o.kind)
    ).toEqual(['weekly', 'full', 'fable'])
    expect(
      offers({
        session: { usedPercent: 100, resetsAt: Date.parse(PAST) },
        claudeResetGrants: { grants, exhausted: ['five_hour'], atLimit: true }
      })
    ).toEqual([])
    // Trusts server exhausted/atLimit below 100% (e.g. 94% weekly with Fable exhausted).
    expect(
      offers({
        weekly: { usedPercent: 94 },
        claudeResetGrants: {
          grants,
          exhausted: ['seven_day_overage_included'],
          atLimit: true
        }
      }).map((o) => o.kind)
    ).toEqual(['fable'])
    expect(
      offers({
        weekly: { usedPercent: 94 },
        claudeResetGrants: { grants, exhausted: [], atLimit: true }
      }).map((o) => o.kind)
    ).toEqual(['session', 'weekly', 'fable', 'full'])
    expect(
      offers({
        weekly: { usedPercent: 45 },
        claudeResetGrants: { grants, exhausted: [], atLimit: false }
      })
    ).toEqual([])
  })
})
