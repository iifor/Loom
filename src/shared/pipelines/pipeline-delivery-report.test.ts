import { describe, expect, it } from 'vitest'
import { parsePipelineDeliveryReport } from './pipeline-delivery-report'

const BRIEF = { version: 2, acceptance: ['one', 'two'] }
const block = (value: unknown) => `Done.\n\`\`\`loom-delivery\n${JSON.stringify(value)}\n\`\`\`\n`
const both = [
  { criterion: 1, outcome: 'passed', evidence: ['a.png'] },
  { criterion: 2, outcome: 'failed', note: 'slow' }
]
const read = (value: unknown) => parsePipelineDeliveryReport(block(value), BRIEF)

describe('parsePipelineDeliveryReport', () => {
  it('takes a complete report on the confirmed version', () => {
    const parsed = read({ version: 2, status: 'ok', summary: 's', acceptance: both })
    expect(parsed?.ok && parsed.report.acceptance.map((entry) => entry.outcome)).toEqual([
      'passed',
      'failed'
    ])
    expect(parsePipelineDeliveryReport('Still working on it.', BRIEF)).toBeNull()
  })

  it('refuses another version, a criterion left out, and a pass without evidence', () => {
    expect(read({ version: 1, status: 'ok', summary: 's', acceptance: both })?.ok).toBe(false)
    expect(read({ version: 1, status: 'needs_change', summary: 's' })?.ok).toBe(false)
    expect(read({ version: 2, status: 'ok', summary: 's', acceptance: [both[0]] })?.ok).toBe(false)
    const bare = [{ criterion: 1, outcome: 'passed' }, both[1]]
    expect(read({ version: 2, status: 'ok', summary: 's', acceptance: bare })?.ok).toBe(false)
  })
})
