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

  it('refuses answers that do not match the checks asked for', () => {
    const report = (...checks: object[]) =>
      `\`\`\`loom-check\n${JSON.stringify({ outcome: 'passed', summary: 's', checks })}\n\`\`\``
    const check = (n?: number) => ({ text: 't', outcome: 'passed', n })
    const listed = ['first', 'second']
    const read = parsePipelineCheckReport(report(check(2), check(1)), { listed })
    expect(read?.ok && read.report.checks.map(({ text, n }) => [text, n])).toEqual([
      ['first', 1],
      ['second', 2]
    ])
    expect(parsePipelineCheckReport(report(check(1)), { listed })?.ok).toBe(false)
    expect(parsePipelineCheckReport(report(check(1), check(1)), { listed })?.ok).toBe(false)
    expect(parsePipelineCheckReport(report(check()), { compares: true })?.ok).toBe(false)
  })
})
