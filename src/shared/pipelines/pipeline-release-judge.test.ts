import { describe, expect, it } from 'vitest'
import type { PipelineCheckOutcome, PipelineReleaseVerdict } from './pipeline-release'
import { judgeLive, withSecondLook } from './pipeline-release-judge'

type Pair = [before: PipelineCheckOutcome, preview: PipelineCheckOutcome]

const verdict = (
  outcome: PipelineCheckOutcome,
  checks: PipelineReleaseVerdict['checks']
): PipelineReleaseVerdict => ({ outcome, summary: '', checks, evidence: [] })
const live = (outcome: PipelineCheckOutcome) => verdict(outcome, [{ text: 't', outcome, note: '' }])
const compared = ([before, outcome]: Pair) =>
  verdict(outcome, [{ text: 't', outcome, before, note: '' }])

describe('judgeLive', () => {
  it('puts the old version back only for what worked on it and fails now', () => {
    const judge = (now: PipelineCheckOutcome, pair: Pair) => judgeLive(live(now), compared(pair))
    expect(judge('failed', ['passed', 'passed'])).toBe('broken')
    expect(judge('failed', ['failed', 'passed'])).toBe('unclear')
    expect(judge('failed', ['unchecked', 'passed'])).toBe('unclear')
    expect(judge('failed', ['failed', 'failed'])).toBe('fine')
    expect(judge('unchecked', ['passed', 'passed'])).toBe('unclear')
    expect(judge('passed', ['passed', 'passed'])).toBe('fine')
    expect(judgeLive(live('failed'), null)).toBe('broken')
    expect(judgeLive(verdict('unchecked', []), compared(['passed', 'passed']))).toBe('unclear')
  })

  it('needs the second look to confirm a failure', () => {
    const before = compared(['passed', 'passed'])
    const after = (second: PipelineReleaseVerdict) =>
      judgeLive(withSecondLook(live('failed'), second), before)
    expect(after(live('failed'))).toBe('broken')
    expect(after(live('passed'))).toBe('fine')
    expect(after(verdict('unchecked', []))).toBe('unclear')
  })
})
