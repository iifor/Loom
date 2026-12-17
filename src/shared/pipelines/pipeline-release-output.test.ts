import { describe, expect, it } from 'vitest'
import { parsePipelineCheckReport } from './pipeline-release-output'

const said = (outcome: string, ...checks: string[]): string =>
  `Done.\n\`\`\`loom-check\n${JSON.stringify({
    outcome,
    summary: 's',
    checks: checks.map((each) => ({ text: 't', outcome: each }))
  })}\n\`\`\``

describe('parsePipelineCheckReport', () => {
  it('refuses a report whose outcome and checks disagree, as "failed" rolls a release back', () => {
    const ok = (text: string) => parsePipelineCheckReport(text)?.ok
    expect(ok(said('passed', 'passed', 'passed'))).toBe(true)
    expect(ok(said('failed', 'passed', 'failed'))).toBe(true)
    expect(ok(said('unchecked', 'passed', 'unchecked'))).toBe(true)
    expect(ok(said('failed', 'passed'))).toBe(false)
    expect(ok(said('passed', 'failed'))).toBe(false)
    expect(ok(said('passed', 'unchecked'))).toBe(false)
    expect(ok(said('unchecked', 'passed'))).toBe(false)
    expect(ok(said('passed'))).toBe(false)
    expect(ok('still looking')).toBeUndefined()
  })
})
