import { buildAutomationRrule } from '../../../../shared/automations/scheduling/automation-schedule-occurrences'
import { describeAutomationSchedule } from '../../../../shared/automations/scheduling/automation-schedules'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { PipelineConfig } from '../../../../shared/pipelines/pipeline-records'
import {
  pipelineReleaseConfigOf,
  pipelineReleaseDraft,
  type PipelineReleaseDraft
} from './pipeline-release-draft'

export type PipelineDraft = {
  name: string
  goal: string
  repeat: 'manual' | 'daily' | 'weekdays' | 'weekly' | 'custom'
  time: string
  dayOfWeek: number
  /** A schedule this form has no choices for, kept as it is. */
  customSchedule: string | null
  minNewItems: string
  capabilityId: string
  params: Record<string, string>
  discussion: 'group' | 'temporary'
  groupId: string
  moderatorBotId: string
  /** `key` only tells the form's rows apart. */
  members: { key: string; botId: string; role: string }[]
  rounds: string
  delivers: boolean
  /** Null is a new folder for each requirement. */
  projectId: string | null
  flowId: string | null
  toolIds: string[]
  maxSendBacks: string
  maxHours: string
  release: PipelineReleaseDraft
}

export function newDraftMember(): PipelineDraft['members'][number] {
  return { key: createNonSecureContextUuid(), botId: '', role: '' }
}

export function pipelineDraft(config: PipelineConfig | null): PipelineDraft {
  const draft: PipelineDraft = {
    name: '',
    goal: '',
    repeat: 'manual',
    time: '09:00',
    dayOfWeek: 1,
    customSchedule: null,
    minNewItems: '3',
    capabilityId: '',
    params: {},
    discussion: 'group',
    groupId: '',
    moderatorBotId: '',
    members: [newDraftMember()],
    rounds: '3',
    delivers: false,
    projectId: null,
    flowId: null,
    toolIds: [],
    maxSendBacks: '2',
    maxHours: '3',
    release: pipelineReleaseDraft(config?.release ?? null)
  }
  if (!config) {
    return draft
  }
  const { discussion } = config
  Object.assign(draft, {
    name: config.name,
    goal: config.goal,
    minNewItems: String(config.minNewItems),
    capabilityId: config.collect.capabilityId,
    params: config.collect.params,
    discussion: discussion.kind
  })
  if (discussion.kind === 'group') {
    draft.groupId = discussion.groupId
  } else {
    draft.moderatorBotId = discussion.moderatorBotId
    draft.members = discussion.members.map((member) => ({ ...newDraftMember(), ...member }))
    draft.rounds = String(discussion.rounds)
  }
  if (config.delivery) {
    const { place, flowId, capabilityIds, maxSendBacks, maxHours } = config.delivery
    Object.assign(draft, {
      delivers: true,
      projectId: place.kind === 'project' ? place.projectId : null,
      flowId,
      toolIds: capabilityIds,
      maxSendBacks: String(maxSendBacks),
      maxHours: String(maxHours)
    })
  }
  if (config.schedule) {
    const schedule = describeAutomationSchedule(config.schedule)
    if (schedule.kind === 'daily' || schedule.kind === 'weekdays' || schedule.kind === 'weekly') {
      const pad = (part: number) => String(part).padStart(2, '0')
      draft.repeat = schedule.kind
      draft.time = `${pad(schedule.hour)}:${pad(schedule.minute)}`
      draft.dayOfWeek = schedule.kind === 'weekly' ? schedule.dayOfWeek : 1
    } else {
      draft.repeat = 'custom'
      draft.customSchedule = config.schedule
    }
  }
  return draft
}

function draftSchedule(draft: PipelineDraft): string | null {
  if (draft.repeat === 'manual') {
    return null
  }
  if (draft.repeat === 'custom') {
    return draft.customSchedule
  }
  const [hour, minute] = draft.time.split(':').map(Number)
  return buildAutomationRrule({ preset: draft.repeat, hour, minute, dayOfWeek: draft.dayOfWeek })
}

function wholeBetween(value: string, min: number, max: number): number | null {
  const number = Number(value)
  return Number.isInteger(number) && number >= min && number <= max ? number : null
}

/** Undefined while a limit is out of range. */
function draftDelivery(draft: PipelineDraft): PipelineConfig['delivery'] | undefined {
  if (!draft.delivers) {
    return null
  }
  const maxSendBacks = wholeBetween(draft.maxSendBacks, 1, 9)
  const maxHours = wholeBetween(draft.maxHours, 1, 24)
  return maxSendBacks === null || maxHours === null
    ? undefined
    : {
        place: draft.projectId
          ? { kind: 'project', projectId: draft.projectId }
          : { kind: 'folder' },
        flowId: draft.flowId,
        capabilityIds: draft.toolIds,
        maxSendBacks,
        maxHours
      }
}

/** Null until every required field is filled. */
export function pipelineConfigOf(draft: PipelineDraft): PipelineConfig | null {
  const minNewItems = Number(draft.minNewItems)
  const rounds = Number(draft.rounds)
  const members = draft.members.flatMap(({ botId, role }) => (botId ? [{ botId, role }] : []))
  const discussion =
    draft.discussion === 'group'
      ? draft.groupId && { kind: 'group' as const, groupId: draft.groupId }
      : draft.moderatorBotId &&
        members.length > 0 &&
        Number.isInteger(rounds) &&
        rounds >= 1 &&
        rounds <= 10 && {
          kind: 'temporary' as const,
          moderatorBotId: draft.moderatorBotId,
          members,
          rounds
        }
  const delivery = draftDelivery(draft)
  const release = delivery ? pipelineReleaseConfigOf(draft.release) : null
  if (
    delivery === undefined ||
    release === undefined ||
    !draft.name.trim() ||
    !draft.goal.trim() ||
    !draft.capabilityId ||
    !discussion ||
    !Number.isInteger(minNewItems) ||
    minNewItems < 1 ||
    (draft.repeat !== 'manual' && draft.repeat !== 'custom' && !draft.time)
  ) {
    return null
  }
  return {
    name: draft.name.trim(),
    goal: draft.goal.trim(),
    schedule: draftSchedule(draft),
    minNewItems,
    collect: { capabilityId: draft.capabilityId, params: draft.params },
    discussion,
    delivery,
    release
  }
}
