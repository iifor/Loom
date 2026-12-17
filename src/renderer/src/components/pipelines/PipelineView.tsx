import React, { useCallback, useState } from 'react'
import { PipelineBriefCard } from './PipelineBriefCard'
import { callPipelines, usePipelineRead, type PipelineRead } from './pipeline-calls'
import { pipelineCycleLabel } from './pipeline-copy'
import { PipelineDeliveryList } from './PipelineDeliveryList'
import { PipelineRound } from './PipelineRound'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

function RoundList({
  cycles,
  selected,
  onSelect
}: {
  cycles: PipelineRead['cycles']
  selected: string
  onSelect: (cycleId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const time = new Intl.DateTimeFormat(useIntlLocale(), { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">{t('pipelines.round.all', 'Rounds')}</h2>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {cycles.map((cycle) => (
          <li key={cycle.id}>
            <button
              type="button"
              data-current={cycle.id === selected}
              aria-current={cycle.id === selected ? 'true' : undefined}
              onClick={() => onSelect(cycle.id)}
              className={cn(
                'flex w-full items-center gap-3 px-3 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                cycle.id === selected && 'bg-accent'
              )}
            >
              <span className="w-10 shrink-0 text-muted-foreground tabular-nums">
                #{cycle.number}
              </span>
              <span className="min-w-0 flex-1 truncate">{pipelineCycleLabel(cycle, t)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {time.format(cycle.startedAt)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** One pipeline: the round picked (its newest at first), what still waits, and its earlier rounds. */
export function PipelineView({
  hostId,
  pipelineId,
  onOpenDelivery
}: {
  hostId: ExecutionHostId
  pipelineId: string
  onOpenDelivery: (deliveryId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const load = useCallback(
    () => callPipelines(hostId, 'pipelines.read', { pipelineId }),
    [hostId, pipelineId]
  )
  const { value, error } = usePipelineRead(load, hostId)
  const [picked, setPicked] = useState<string | null>(null)
  const cycles = value?.cycles ?? []
  const newest = cycles[0]
  const shown = cycles.find((cycle) => cycle.id === picked) ?? newest
  const left = value?.candidates ?? []
  return (
    <div className="mx-auto w-full max-w-4xl space-y-8 px-(--rail-page-gutter) py-6">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {value && !shown ? (
        <p className="text-sm text-muted-foreground">
          {t(
            'pipelines.round.none',
            'No rounds yet. Run it now to collect and start a discussion.'
          )}
        </p>
      ) : null}
      {value && value.deliveries.length > 0 ? (
        <PipelineDeliveryList deliveries={value.deliveries} onOpen={onOpenDelivery} />
      ) : null}
      {shown ? (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold">
            {t('pipelines.round.title', 'Round {{number}}', { number: shown.number })}
          </h2>
          <PipelineRound key={shown.id} hostId={hostId} cycleId={shown.id} />
        </div>
      ) : null}
      {left.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">
            {t('pipelines.candidates', 'Left for the next discussion')}
          </h2>
          <ul className="space-y-2">
            {left.map((brief) => (
              <PipelineBriefCard key={brief.uid} brief={brief} others={left} defaultOpen={false} />
            ))}
          </ul>
        </section>
      ) : null}
      {shown && cycles.length > 1 ? (
        <RoundList cycles={cycles} selected={shown.id} onSelect={setPicked} />
      ) : null}
    </div>
  )
}
