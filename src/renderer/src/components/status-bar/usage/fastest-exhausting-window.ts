import { clampUsedPercent } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { validResetAt } from '../../../../../shared/agent-usage/rate-limits/rate-limit-reset-format'
import type { RateLimitWindow } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'

function estimatedTimeToExhaustMs(window: RateLimitWindow, now: number): number | null {
  const used = clampUsedPercent(window.usedPercent)
  if (used >= 100) {
    return 0
  }
  if (used <= 0 || window.windowMinutes <= 0) {
    return null
  }
  const resetsAt = validResetAt(window.resetsAt)
  if (resetsAt === null || resetsAt <= now) {
    return null
  }
  const windowMs = window.windowMinutes * 60_000
  const elapsedMs = windowMs - (resetsAt - now)
  if (elapsedMs <= 0) {
    return null
  }
  return (elapsedMs * (100 - used)) / used
}

function compareWindowDuration(a: RateLimitWindow, b: RateLimitWindow): number {
  if (a.windowMinutes === b.windowMinutes) {
    return 0
  }
  if (a.windowMinutes <= 0) {
    return 1
  }
  if (b.windowMinutes <= 0) {
    return -1
  }
  return a.windowMinutes - b.windowMinutes
}

function isFasterExhausting(
  candidate: RateLimitWindow,
  current: RateLimitWindow,
  now: number
): boolean {
  const candidateTte = estimatedTimeToExhaustMs(candidate, now)
  const currentTte = estimatedTimeToExhaustMs(current, now)
  if (candidateTte !== null && currentTte !== null && candidateTte !== currentTte) {
    return candidateTte < currentTte
  }
  // When burn rate cannot be compared, prefer the smaller remaining quota, then the shorter window.
  const candidateRemaining = 100 - clampUsedPercent(candidate.usedPercent)
  const currentRemaining = 100 - clampUsedPercent(current.usedPercent)
  if (candidateRemaining !== currentRemaining) {
    return candidateRemaining < currentRemaining
  }
  return compareWindowDuration(candidate, current) < 0
}

/** Pick the single window projected to exhaust fastest; falls back to smaller remaining quota, then shorter window. */
export function pickFastestExhaustingWindow<T extends RateLimitWindow>(
  windows: readonly T[],
  now: number = Date.now()
): T | null {
  if (windows.length === 0) {
    return null
  }
  let best = windows[0]
  for (let i = 1; i < windows.length; i++) {
    if (isFasterExhausting(windows[i], best, now)) {
      best = windows[i]
    }
  }
  return best
}
