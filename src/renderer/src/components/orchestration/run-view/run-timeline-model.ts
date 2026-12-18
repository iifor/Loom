import {
  parseOrchestrationSendBack,
  type OrchestrationSendBackRecord
} from '../../../../../shared/orchestration/orchestration-send-back'
import type { Translate } from '@/i18n/use-translate'
import type { RunActivitySnapshot, RunDispatch } from './run-activity-types'
import { agentName, readableProgress, taskLabel, timeOf } from './run-view-model'
import { reportDispatchMatcher } from './run-report-dispatch'

export type RunActorRole = 'coordinator' | 'worker' | 'you'
export type RunActor = { name: string; role: RunActorRole }

export type RunTimelineEntry =
  | {
      kind: 'event'
      dispatches?: { taskId: string; text: string; at: string; key: string }[]
      key: string
      at: string
      taskId?: string
      actor: RunActor
      text: string
      body: string
      tone: 'default' | 'success' | 'danger'
      /** When the work this entry closes was handed out, so one row shows the whole span. */
      since?: string | null
    }
  | {
      kind: 'clarify'
      key: string
      at: string
      taskId?: string
      asker: RunActor
      answerer: RunActor
      task: string
      question: string
      status: 'pending' | 'answered' | 'closed'
      answer: string | null
      answeredAt: string | null
    }
  | {
      kind: 'live'
      key: string
      at: string
      taskId?: string
      actor: RunActor
      task: string
      text: string
      since: string | null
      handle: string | null
    }

const REPORT_TYPES = new Set(['worker_done', 'escalation', 'handoff', 'merge_ready', 'status'])

function cleanBody(body: string): string {
  return body.trim()
}

function sendBackEntry(
  message: RunActivitySnapshot['messages'][number],
  record: OrchestrationSendBackRecord,
  coordinator: RunActor,
  labels: Map<string, string>,
  t: Translate
): RunTimelineEntry {
  const to = labels.get(record.toTaskId) ?? record.toTaskId
  const from = labels.get(record.fromTaskId) ?? record.fromTaskId
  return {
    kind: 'event',
    key: `message:${message.id}`,
    at: message.created_at,
    taskId: record.toTaskId,
    actor: coordinator,
    text:
      record.outcome === 'reopened'
        ? t(
            'orchestration.run.event.sentBack',
            'Sent "{{to}}" back for round {{round}} of {{max}}, after "{{from}}" failed',
            {
              to,
              from,
              round: record.round,
              max: record.maxRounds
            }
          )
        : t(
            'orchestration.run.event.sendBackLimit',
            '"{{to}}" was sent back {{max}} times and still fails; asking you how to continue',
            {
              to,
              max: record.maxRounds
            }
          ),
    body: cleanBody(record.reason),
    tone: 'danger'
  }
}

export function runTimeline(snapshot: RunActivitySnapshot, t: Translate): RunTimelineEntry[] {
  const coordinator: RunActor = {
    name: t('orchestration.run.coordinator', 'Coordinator'),
    role: 'coordinator'
  }
  const you: RunActor = { name: t('orchestration.run.you', 'You'), role: 'you' }
  const labels = new Map(snapshot.tasks.map((task) => [task.id, taskLabel(task)]))
  const dispatchById = new Map(snapshot.dispatches.map((d) => [d.id, d]))
  const workerOf = (dispatch: RunDispatch | undefined): RunActor => ({
    name: agentName(dispatch?.agent, t('orchestration.run.worker', 'Worker')),
    role: 'worker'
  })
  const actorOfHandle = (handle: string): RunActor => {
    if (handle === snapshot.run.coordinator_handle) {
      return coordinator
    }
    const dispatch = snapshot.dispatches.find((d) => d.assignee_handle === handle)
    return dispatch ? workerOf(dispatch) : { name: handle, role: 'worker' }
  }
  const entries: RunTimelineEntry[] = []

  // A dispatch row is folded into whatever closes it (report, failure, live work), so each task reads as one row.
  const covered = new Set<string>()
  const dispatchOfMessage = reportDispatchMatcher(snapshot.dispatches)
  const attemptsByTask = new Map<string, number>()
  for (const dispatch of snapshot.dispatches) {
    const attempt = (attemptsByTask.get(dispatch.task_id) ?? 0) + 1
    attemptsByTask.set(dispatch.task_id, attempt)
    const task = labels.get(dispatch.task_id) ?? dispatch.task_id
    const worker = workerOf(dispatch)
    entries.push({
      kind: 'event',
      key: `dispatch:${dispatch.id}`,
      taskId: dispatch.task_id,
      at: dispatch.dispatched_at ?? dispatch.created_at,
      actor: coordinator,
      text:
        attempt === 1
          ? t('orchestration.run.event.dispatched', 'Gave "{{task}}" to {{agent}}', {
              task,
              agent: worker.name
            })
          : t(
              'orchestration.run.event.redispatched',
              'Sent "{{task}}" back to {{agent}} (attempt {{attempt}})',
              {
                task,
                agent: worker.name,
                attempt
              }
            ),
      body: '',
      tone: 'default'
    })
    if (dispatch.status === 'failed' || dispatch.status === 'circuit_broken') {
      entries.push({
        kind: 'event',
        key: `failed:${dispatch.id}`,
        taskId: dispatch.task_id,
        at: dispatch.completed_at ?? dispatch.created_at,
        actor: worker,
        text: t('orchestration.run.event.failed', '"{{task}}" did not pass', { task }),
        body: dispatch.last_failure ? cleanBody(dispatch.last_failure) : '',
        tone: 'danger',
        since: dispatch.dispatched_at
      })
      covered.add(dispatch.id)
    }
  }

  for (const message of snapshot.messages) {
    const sendBack = parseOrchestrationSendBack(message.payload)
    if (sendBack) {
      entries.push(sendBackEntry(message, sendBack, coordinator, labels, t))
      continue
    }
    if (!REPORT_TYPES.has(message.type)) {
      continue
    }
    const source = message.type === 'worker_done' ? dispatchOfMessage(message) : undefined
    const sourceTask = source ? labels.get(source.task_id) : undefined
    if (source) {
      covered.add(source.id)
    }
    entries.push({
      kind: 'event',
      key: `message:${message.id}`,
      at: message.created_at,
      taskId: source?.task_id,
      since: source?.dispatched_at ?? null,
      actor: actorOfHandle(message.from_handle),
      text:
        message.type === 'worker_done'
          ? sourceTask
            ? t('orchestration.run.event.finishedTask', 'Finished "{{task}}"', {
                task: sourceTask
              })
            : t('orchestration.run.event.reported', 'Finished and reported')
          : message.type === 'escalation'
            ? t('orchestration.run.event.escalated', 'Raised a problem')
            : message.subject || t('orchestration.run.event.update', 'Posted an update'),
      body: cleanBody(
        message.type === 'worker_done' ? message.body : message.body || message.subject
      ),
      tone:
        message.type === 'escalation'
          ? 'danger'
          : message.type === 'worker_done'
            ? 'success'
            : 'default'
    })
  }

  const messageById = new Map(snapshot.messages.map((m) => [m.id, m]))
  for (const question of snapshot.questions) {
    const dispatch = dispatchById.get(question.dispatch_id)
    entries.push({
      kind: 'clarify',
      key: `question:${question.message_id}`,
      taskId: dispatch?.task_id,
      at: question.created_at,
      asker: workerOf(dispatch),
      answerer: coordinator,
      task: dispatch ? (labels.get(dispatch.task_id) ?? '') : '',
      question: messageById.get(question.message_id)?.body ?? '',
      status: question.status,
      answer: question.answer_body,
      answeredAt: question.answered_at
    })
  }
  for (const gate of snapshot.gates) {
    entries.push({
      kind: 'clarify',
      key: `gate:${gate.id}`,
      taskId: gate.task_id,
      at: gate.created_at,
      asker: coordinator,
      answerer: you,
      task: labels.get(gate.task_id) ?? '',
      question: gate.question,
      status:
        gate.status === 'pending' ? 'pending' : gate.status === 'resolved' ? 'answered' : 'closed',
      answer: gate.resolution,
      answeredAt: gate.resolved_at
    })
  }

  for (const dispatch of snapshot.dispatches) {
    if (dispatch.status === 'dispatched') {
      covered.add(dispatch.id)
    }
  }
  const shown = entries.filter(
    (entry) =>
      !entry.key.startsWith('dispatch:') || !covered.has(entry.key.slice('dispatch:'.length))
  )
  shown.sort((a, b) => timeOf(a.at) - timeOf(b.at))
  for (const dispatch of snapshot.dispatches) {
    if (dispatch.status !== 'dispatched') {
      continue
    }
    shown.push({
      kind: 'live',
      key: `live:${dispatch.id}`,
      taskId: dispatch.task_id,
      at: dispatch.progress_updated_at ?? dispatch.dispatched_at ?? dispatch.created_at,
      actor: workerOf(dispatch),
      task: labels.get(dispatch.task_id) ?? dispatch.task_id,
      text:
        readableProgress(dispatch.progress_note) ?? t('orchestration.run.task.working', 'Working…'),
      since: dispatch.dispatched_at,
      handle: dispatch.assignee_handle
    })
  }
  const grouped: RunTimelineEntry[] = []
  for (const entry of shown) {
    if (entry.kind !== 'event' || !entry.key.startsWith('dispatch:') || !entry.taskId) {
      grouped.push(entry)
      continue
    }
    const dispatch = { taskId: entry.taskId, text: entry.text, at: entry.at, key: entry.key }
    const previous = grouped.at(-1)
    if (previous?.kind === 'event' && previous.dispatches) {
      previous.dispatches.push(dispatch)
      previous.text = t('orchestration.run.event.dispatchGroup', '{{count}} assignments', {
        count: previous.dispatches.length
      })
    } else {
      grouped.push({ ...entry, dispatches: [dispatch] })
    }
  }
  return grouped
}
