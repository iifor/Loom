import { PipelineBriefContent } from '../../shared/pipelines/pipeline-brief'
import { PipelineMaterialInput } from '../../shared/pipelines/pipeline-capability'
import {
  PipelineConfig,
  type PipelineBrief,
  type PipelineConfig as Config,
  type PipelineCycle,
  type PipelineMaterial
} from '../../shared/pipelines/pipeline-records'
import {
  PipelineDeliveryConfig,
  type PipelineDelivery,
  type PipelineDeliveryAttempt
} from '../../shared/pipelines/pipeline-delivery'

type Row = Record<string, unknown>

export type PipelineRecord = {
  id: string
  config: Config
  paused: boolean
  scheduledThrough: number
}

export type CycleRecord = PipelineCycle & {
  config: Config
  requestMessageId: string | null
  repairs: number
}

export type BriefRow = Omit<PipelineBrief, 'evidence'> & {
  evidence: { cycleId: string; number: number }[]
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)

export function pipelineRow(row: Row): PipelineRecord {
  return {
    id: String(row.id),
    config: PipelineConfig.parse(JSON.parse(String(row.config))),
    paused: row.paused === 1,
    scheduledThrough: Number(row.scheduled_through)
  }
}

export function cycleRow(row: Row): CycleRecord {
  return {
    id: String(row.id),
    pipelineId: String(row.pipeline_id),
    number: Number(row.number),
    config: PipelineConfig.parse(JSON.parse(String(row.config))),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the column's CHECK allows only these.
    status: row.status as PipelineCycle['status'],
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only PipelineStore.end writes it.
    outcome: text(row.outcome) as PipelineCycle['outcome'],
    note: text(row.note),
    failure: row.failure ? JSON.parse(String(row.failure)) : null,
    materialCount: Number(row.material_count),
    waitingCount: Number(row.waiting_count),
    groupId: text(row.group_id),
    threadId: text(row.thread_id),
    requestMessageId: text(row.request_message_id),
    repairs: Number(row.repairs),
    startedAt: Number(row.started_at),
    endedAt: row.ended_at === null ? null : Number(row.ended_at)
  }
}

export function materialRow(row: Row): PipelineMaterial {
  const item = PipelineMaterialInput.parse(JSON.parse(String(row.content)))
  return {
    number: Number(row.number),
    itemId: item.id,
    title: item.title ?? null,
    text: item.text,
    url: item.url ?? null,
    author: item.author ?? null,
    createdAt: item.createdAt ?? null
  }
}

export function briefRow(row: Row): BriefRow {
  return {
    uid: String(row.uid),
    number: Number(row.number),
    version: Number(row.version),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the column's CHECK allows only these.
    status: row.status as PipelineBrief['status'],
    content: PipelineBriefContent.parse(JSON.parse(String(row.content))),
    evidence: JSON.parse(String(row.evidence)),
    dependsOn: JSON.parse(String(row.depends_on)),
    cycleId: String(row.cycle_id),
    returnNote: text(row.return_note)
  }
}

export type DeliveryRecord = Omit<PipelineDelivery, 'waitsFor'> & {
  nextComment: string | null
  config: PipelineDeliveryConfig | null
  requestId: string | null
  requestText: string | null
  requestedAt: number | null
  nudges: number
  repairs: number
}

const time = (value: unknown): number | null => (value === null ? null : Number(value))

export function deliveryRow(row: Row): DeliveryRecord {
  const content = PipelineBriefContent.parse(JSON.parse(String(row.content)))
  return {
    id: String(row.id),
    pipelineId: String(row.pipeline_id),
    briefUid: String(row.brief_uid),
    briefNumber: Number(row.brief_number),
    briefVersion: Number(row.brief_version),
    title: content.title,
    priority: content.priority,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the column's CHECK allows only these.
    status: row.status as PipelineDelivery['status'],
    attempt: Number(row.attempt),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the releases table's CHECK allows only these.
    release: row.release_status as PipelineDelivery['release'],
    nextComment: text(row.next_comment),
    config: row.config ? PipelineDeliveryConfig.parse(JSON.parse(String(row.config))) : null,
    workspace: row.workspace ? JSON.parse(String(row.workspace)) : null,
    folder: text(row.folder),
    sessionId: text(row.session_id),
    requestId: text(row.request_id),
    requestText: text(row.request_text),
    requestedAt: time(row.requested_at),
    nudges: Number(row.nudges),
    repairs: Number(row.repairs),
    deadlineAt: time(row.deadline_at),
    createdAt: Number(row.created_at),
    endedAt: time(row.ended_at)
  }
}

export function deliveryAttemptRow(row: Row): PipelineDeliveryAttempt {
  return {
    number: Number(row.number),
    comment: text(row.comment),
    startedAt: Number(row.started_at),
    endedAt: time(row.ended_at),
    result: row.result ? JSON.parse(String(row.result)) : null,
    failure: row.failure ? JSON.parse(String(row.failure)) : null
  }
}
