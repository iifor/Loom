// Whether a check that fails was broken by this release, or was never right to begin with.
import type { PipelineReleaseVerdict } from './pipeline-release'

/** On the preview: something that works live would stop working. */
export const previewBreaksSomething = ({ checks }: PipelineReleaseVerdict): boolean =>
  checks.some(({ before, outcome }) => before === 'passed' && outcome === 'failed')

/** `broken` puts the old version back; `unclear` leaves that to the owner. `before` holds the same
 *  checks in the same order, or is null when nothing was compared. */
export function judgeLive(
  live: PipelineReleaseVerdict,
  before: PipelineReleaseVerdict | null
): 'fine' | 'broken' | 'unclear' {
  if (live.checks.length === 0) {
    return live.outcome === 'passed' ? 'fine' : live.outcome === 'failed' ? 'broken' : 'unclear'
  }
  const results = live.checks.map(({ outcome }, at) => {
    const known = before?.checks[at]
    if (outcome === 'passed') {
      return 'fine'
    }
    if (outcome === 'failed' && (!known || known.before === 'passed')) {
      return 'broken'
    }
    // The owner already saw this one not pass on the preview, and said yes.
    return known && known.outcome !== 'passed' ? 'fine' : 'unclear'
  })
  return results.includes('broken') ? 'broken' : results.includes('unclear') ? 'unclear' : 'fine'
}

/** What a second look at the checks that didn't pass makes of the first. */
export function withSecondLook(
  first: PipelineReleaseVerdict,
  second: PipelineReleaseVerdict
): PipelineReleaseVerdict {
  const again = [...second.checks]
  // A failure nobody could confirm is not enough to put the old version back.
  const checks = first.checks.map((check) =>
    check.outcome === 'passed'
      ? check
      : (again.shift() ?? { ...check, outcome: 'unchecked' as const })
  )
  return {
    outcome: checks.some(({ outcome }) => outcome === 'failed')
      ? 'failed'
      : checks.every(({ outcome }) => outcome === 'passed')
        ? 'passed'
        : 'unchecked',
    summary: second.summary || first.summary,
    checks,
    evidence: [...first.evidence, ...second.evidence]
  }
}
