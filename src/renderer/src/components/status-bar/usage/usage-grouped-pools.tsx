import React from 'react'
import type { RateLimitBucket } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import {
  createPoolGroupLabelIndex,
  formatPoolGroupLabel,
  type GroupedUsagePool
} from '../../../../../shared/agent-usage/display/grouped-usage-pool'
import { pickFastestExhaustingWindow } from './fastest-exhausting-window'
import { formatPoolWindowLabel } from './usage-pool-label'
import { formatBareUsagePercentage } from './usage-percentage-label'
import { useTranslate } from '../../../i18n/use-translate'

/** Render only the single fastest-exhausting pool and window for the status bar. */
export function GroupedPoolUsage({
  visibleBuckets,
  allBuckets,
  display,
  now
}: {
  visibleBuckets: readonly GroupedUsagePool[]
  allBuckets: readonly RateLimitBucket[]
  display: UsagePercentageDisplay
  now?: number
}): React.JSX.Element | null {
  const t = useTranslate()
  const chosen = pickFastestExhaustingWindow(visibleBuckets, now)
  if (!chosen) {
    return null
  }
  const poolLabels = createPoolGroupLabelIndex(allBuckets)
  const percentage = formatBareUsagePercentage(chosen.usedPercent, display, t)
  const window = formatPoolWindowLabel(chosen, t, now)
  return (
    <>
      <span className="max-w-[120px] truncate" title={chosen.group}>
        {formatPoolGroupLabel(chosen.group, poolLabels)}
      </span>
      <span className="tabular-nums">{`${percentage} ${window}`.trim()}</span>
    </>
  )
}
