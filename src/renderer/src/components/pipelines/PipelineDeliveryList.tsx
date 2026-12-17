import React from 'react'
import type { PipelineDelivery } from '../../../../shared/pipelines/pipeline-delivery'
import { PIPELINE_RELEASE_LIVE } from '../../../../shared/pipelines/pipeline-release'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { pipelineDeliveryLabel, pipelineDeliveryWaits } from './pipeline-copy'

function rank(delivery: PipelineDelivery): number {
  const { status, release } = delivery
  if (pipelineDeliveryWaits(delivery)) {
    return status === 'failed' ? 1 : 0
  }
  return status === 'working' ||
    release === 'checking' ||
    (release !== null && PIPELINE_RELEASE_LIVE.includes(release))
    ? 2
    : status === 'queued'
      ? 3
      : 4
}

/** Confirmed requirements being carried out, the ones waiting for the owner first. */
export function PipelineDeliveryList({
  deliveries,
  onOpen
}: {
  deliveries: readonly PipelineDelivery[]
  onOpen: (deliveryId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">{t('pipelines.delivery.title', 'Carrying out')}</h2>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {deliveries
          .toSorted((a, b) => rank(a) - rank(b))
          .map((delivery) => (
            <li key={delivery.id}>
              <button
                type="button"
                onClick={() => onOpen(delivery.id)}
                className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span className="w-10 shrink-0 text-muted-foreground tabular-nums">
                  #{delivery.briefNumber}
                </span>
                <span className="min-w-0 flex-1 truncate">{delivery.title}</span>
                <span
                  className={cn(
                    'max-w-60 shrink-0 truncate text-xs text-muted-foreground',
                    pipelineDeliveryWaits(delivery) && 'font-medium text-foreground',
                    delivery.status === 'failed' && 'font-medium text-destructive'
                  )}
                >
                  {pipelineDeliveryLabel(delivery, t)}
                </span>
              </button>
            </li>
          ))}
      </ul>
    </section>
  )
}
