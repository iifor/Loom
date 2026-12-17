import React from 'react'
import { Check, CircleAlert } from 'lucide-react'
import type { PipelineDelivery } from '../../../../shared/pipelines/pipeline-delivery'
import type { PipelineCycle } from '../../../../shared/pipelines/pipeline-records'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

type StageState = 'ahead' | 'now' | 'waiting' | 'failed' | 'done'

function stageStates(cycle: PipelineCycle | null): [StageState, StageState, StageState] {
  switch (cycle?.status) {
    case 'collecting':
      return ['now', 'ahead', 'ahead']
    case 'discussing':
      return ['done', 'now', 'ahead']
    case 'confirming':
      return ['done', 'done', 'waiting']
    case 'failed':
      return cycle.failure?.stage === 'collect'
        ? ['failed', 'ahead', 'ahead']
        : ['done', 'failed', 'ahead']
    case 'done':
      return cycle.outcome === 'confirmed' || cycle.outcome === 'skipped'
        ? ['done', 'done', 'done']
        : cycle.outcome === 'no_briefs'
          ? ['done', 'done', 'ahead']
          : cycle.outcome === 'too_few_items'
            ? ['done', 'ahead', 'ahead']
            : ['ahead', 'ahead', 'ahead']
    case undefined:
      return ['ahead', 'ahead', 'ahead']
  }
}

function deliveryState(delivery: PipelineDelivery | null): StageState {
  switch (delivery?.status) {
    case 'working':
      return 'now'
    case 'confirming':
      return 'waiting'
    case 'failed':
      return 'failed'
    case 'accepted':
      return 'done'
    case 'queued':
    case 'returned':
    case 'dropped':
    case undefined:
      return 'ahead'
  }
}

/** Collect, discuss, confirm, and with `delivery` the work after: which are behind, which is on. */
export function PipelineStageTrack({
  cycle,
  delivery
}: {
  cycle: PipelineCycle | null
  /** Left out where only a round is shown, or the owner carries requirements out. */
  delivery?: PipelineDelivery | null
}): React.JSX.Element {
  const t = useTranslate()
  const states = [...stageStates(cycle), deliveryState(delivery ?? null)]
  const labels = [
    t('pipelines.stage.collect', 'Collect'),
    t('pipelines.stage.discuss', 'Discuss'),
    t('pipelines.stage.confirm', 'Confirm'),
    ...(delivery === undefined ? [] : [t('pipelines.stage.deliver', 'Carry out')])
  ]
  return (
    <ol className="flex items-center gap-1.5 text-xs">
      {labels.map((label, index) => {
        const state = states[index]
        return (
          <React.Fragment key={label}>
            {index > 0 ? <li aria-hidden className="h-px w-4 bg-border" /> : null}
            <li
              aria-current={state === 'now' || state === 'waiting' ? 'step' : undefined}
              className={cn(
                'flex items-center gap-1 whitespace-nowrap',
                state === 'ahead' || state === 'done'
                  ? 'text-muted-foreground'
                  : 'font-medium text-foreground',
                state === 'failed' && 'text-destructive'
              )}
            >
              <span className="flex size-3.5 items-center justify-center">
                {state === 'done' ? <Check className="size-3.5" /> : null}
                {state === 'failed' ? <CircleAlert className="size-3.5" /> : null}
                {state === 'now' ? <LoadingSpinner className="size-3.5" /> : null}
                {state === 'ahead' || state === 'waiting' ? (
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      state === 'waiting' ? 'bg-foreground' : 'border border-muted-foreground/60'
                    )}
                  />
                ) : null}
              </span>
              {label}
            </li>
          </React.Fragment>
        )
      })}
    </ol>
  )
}
