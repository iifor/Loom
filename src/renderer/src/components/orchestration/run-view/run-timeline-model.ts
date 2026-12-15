import {
  parseOrchestrationSendBack,
  type OrchestrationSendBackRecord
} from '../../../../../shared/orchestration/orchestration-send-back'
import type { Translate } from '@/i18n/use-translate'
import type { RunActivitySnapshot, RunDispatch } from './run-activity-types'
import { agentName, taskLabel, timeOf } from './run-view-model'

export type RunActorRole = 'coordinator' | 'worker' | 'you'
export type RunActor = { name: string; role: RunActorRole }

export type RunTimelineEntry =
  | {
      kind: 'event'
      key: string
      at: string
      taskId?: string
      actor: RunActor
      text: string
      lines: string[]
      tone: 'default' | 'success' | 'danger'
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
      options: string[]
    }
  | {
      kind: 'live'
      key: string
      at: string
      taskId?: string
      actor: RunActor
      text: string
      since: string | null
    }

const REPORT_TYPES = new Set(['worker_done', 'escalation', 'handoff', 'merge_ready', 'status'])
const BODY_LINES = 4

function bodyLines(body: string): string[] {
  return body
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, BODY_LINES)
}

function parseOptions(options: string): string[] {
  try {
    const parsed: unknown = JSON.parse(options)
    return Array.isArray(parsed) ? parsed.map((option) => String(option)) : []
  } catch {
    return options ? [options] : []
  }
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
    lines: bodyLines(record.reason),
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

  const firstTask = snapshot.tasks.reduce<string | null>(
    (first, task) => (!first || timeOf(task.created_at) < timeOf(first) ? task.created_at : first),
    null
  )
  if (firstTask) {
    entries.push({
      kind: 'event',
      key: 'plan',
      at: firstTask,
      actor: coordinator,
      text: t('orchestration.run.event.planned', 'Split the request into {{count}} tasks', {
        count: snapshot.tasks.length
      }),
      lines: snapshot.tasks.map((task, i) => `T${i + 1} ${labels.get(task.id) ?? task.id}`),
      tone: 'default'
    })
  }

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
      lines: [],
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
        lines: dispatch.last_failure ? bodyLines(dispatch.last_failure) : [],
        tone: 'danger'
      })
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
    entries.push({
      kind: 'event',
      key: `message:${message.id}`,
      at: message.created_at,
      actor: actorOfHandle(message.from_handle),
      text:
        message.type === 'worker_done'
          ? t('orchestration.run.event.reported', 'Finished and reported')
          : message.type === 'escalation'
            ? t('orchestration.run.event.escalated', 'Raised a problem')
            : message.subject || t('orchestration.run.event.update', 'Posted an update'),
      lines: bodyLines(
        message.type === 'worker_done' ? message.body : message.body || message.subject
      ),
      tone: message.type === 'escalation' ? 'danger' : 'default'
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
      answeredAt: question.answered_at,
      options: []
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
      answeredAt: gate.resolved_at,
      options: parseOptions(gate.options)
    })
  }

  entries.sort((a, b) => timeOf(a.at) - timeOf(b.at))
  for (const dispatch of snapshot.dispatches) {
    if (dispatch.status !== 'dispatched') {
      continue
    }
    entries.push({
      kind: 'live',
      key: `live:${dispatch.id}`,
      taskId: dispatch.task_id,
      at: dispatch.progress_updated_at ?? dispatch.dispatched_at ?? dispatch.created_at,
      actor: workerOf(dispatch),
      text:
        dispatch.progress_note ??
        t('orchestration.run.event.working', 'Working on "{{task}}"', {
          task: labels.get(dispatch.task_id) ?? dispatch.task_id
        }),
      since: dispatch.dispatched_at
    })
  }
  return entries
}
