import { nextAutomationOccurrenceAfter } from '../../shared/automations/scheduling/automation-schedule-occurrences'
import { isRunnableAutomationSchedule } from '../../shared/automations/scheduling/automation-schedule-parsing'
import type { PipelineDeliveryStatus } from '../../shared/pipelines/pipeline-delivery'
import { PIPELINE_RELEASE_LIVE } from '../../shared/pipelines/pipeline-release'
import type { DeliveryRecord, PipelineRecord } from './pipeline-rows'

const SHOWN_FIRST: readonly PipelineDeliveryStatus[] = ['confirming', 'failed', 'working', 'queued']

/** Which of a pipeline's requirements its overview shows: what is going live, else by who waits. */
export function pipelineShownDelivery(all: readonly DeliveryRecord[]): DeliveryRecord | null {
  const releasing = all.find(
    ({ release }) => release !== null && PIPELINE_RELEASE_LIVE.includes(release)
  )
  return (
    releasing ??
    SHOWN_FIRST.flatMap((status) => all.find((entry) => entry.status === status) ?? [])[0] ??
    null
  )
}

export function nextPipelineRunAt(
  { config: { schedule }, paused }: PipelineRecord,
  now: number
): number | null {
  return paused || !schedule || !isRunnableAutomationSchedule(schedule)
    ? null
    : nextAutomationOccurrenceAfter(schedule, 0, now)
}
