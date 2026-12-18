import type { RunDispatch, RunMessage } from './run-activity-types'
import { timeOf } from './run-view-model'

/** Mail names no dispatch: each report takes its sender's unclaimed attempt that finished nearest it. */
export function reportDispatchMatcher(
  dispatches: readonly RunDispatch[]
): (message: RunMessage) => RunDispatch | undefined {
  const claimed = new Set<string>()
  return (message) => {
    const at = timeOf(message.created_at)
    let best: RunDispatch | undefined
    let bestGap = Number.POSITIVE_INFINITY
    for (const dispatch of dispatches) {
      const started = timeOf(dispatch.dispatched_at ?? dispatch.created_at)
      if (
        dispatch.assignee_handle !== message.from_handle ||
        started > at ||
        claimed.has(dispatch.id)
      ) {
        continue
      }
      const finished = timeOf(dispatch.completed_at)
      const gap = finished ? Math.abs(finished - at) : Number.MAX_SAFE_INTEGER
      if (gap < bestGap) {
        best = dispatch
        bestGap = gap
      }
    }
    if (best) {
      claimed.add(best.id)
    }
    return best
  }
}
