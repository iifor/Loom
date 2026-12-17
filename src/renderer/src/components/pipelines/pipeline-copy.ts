import type { PipelineDelivery } from '../../../../shared/pipelines/pipeline-delivery'
import type { PipelineCycle, PipelineSummary } from '../../../../shared/pipelines/pipeline-records'
import { formatUiAutomationSchedule } from '@/components/automations/details/automation-schedule-label'
import type { Translate } from '@/i18n/use-translate'

/** Where a round stands, in a few words. */
export function pipelineCycleLabel(cycle: PipelineCycle | null, t: Translate): string {
  if (!cycle) {
    return t('pipelines.state.never', 'Not run yet')
  }
  switch (cycle.status) {
    case 'collecting':
      return t('pipelines.state.collecting', 'Collecting')
    case 'discussing':
      return t('pipelines.state.discussing', 'In discussion')
    case 'confirming':
      return t('pipelines.state.confirming', 'Waiting for you')
    case 'failed':
      return t('pipelines.state.failed', 'Needs a look')
    case 'done':
      break
  }
  switch (cycle.outcome) {
    case 'confirmed':
      return t('pipelines.state.confirmed', 'Confirmed')
    case 'skipped':
      return t('pipelines.state.skipped', 'None chosen')
    case 'canceled':
      return t('pipelines.state.canceled', 'Given up')
    case 'no_briefs':
      return t('pipelines.state.noBriefs', 'Nothing worth doing')
    case 'too_few_items':
    case null:
      return t('pipelines.state.tooFew', 'Waiting for more items')
  }
}

export function pipelineScheduleLabel(
  { config, paused }: Pick<PipelineSummary, 'config' | 'paused'>,
  t: Translate,
  intlLocale: string
): string {
  if (!config.schedule) {
    return t('pipelines.schedule.manual', 'Run by hand')
  }
  const when = formatUiAutomationSchedule(config.schedule, t, intlLocale)
  return paused ? t('pipelines.schedule.paused', '{{when}} (paused)', { when }) : when
}

export function pipelineDeliveryLabel(delivery: PipelineDelivery, t: Translate): string {
  switch (delivery.status) {
    case 'queued':
      return delivery.waitsFor.length > 0
        ? t('pipelines.delivery.waits', 'After {{titles}}', {
            titles: delivery.waitsFor.join(', ')
          })
        : t('pipelines.delivery.queued', 'Queued')
    case 'working':
      return t('pipelines.delivery.working', 'In progress')
    case 'confirming':
      return t('pipelines.delivery.confirming', 'Result to check')
    case 'failed':
      return t('pipelines.state.failed', 'Needs a look')
    case 'accepted':
      return t('pipelines.delivery.accepted', 'Accepted')
    case 'returned':
      return t('pipelines.delivery.returned', 'Back to discussion')
    case 'dropped':
      return t('pipelines.state.canceled', 'Given up')
  }
}

/** Where the whole pipeline stands: what waits for its owner first. */
export function pipelineStateLabel(
  { cycle, delivery }: Pick<PipelineSummary, 'cycle' | 'delivery'>,
  t: Translate
): string {
  if (cycle?.status === 'confirming') {
    return t('pipelines.state.confirmBriefs', 'Requirements to confirm')
  }
  return delivery ? pipelineDeliveryLabel(delivery, t) : pipelineCycleLabel(cycle, t)
}

/** How many things in this pipeline wait for its owner. */
export function pipelineWaiting({ cycle, delivery }: PipelineSummary): number {
  return (
    Number(cycle?.status === 'confirming') +
    Number(delivery?.status === 'confirming' || delivery?.status === 'failed')
  )
}
