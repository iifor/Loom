import { parseOrchestrationSendBack } from '../../../../../shared/orchestration/orchestration-send-back'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'
import type { Translate } from '@/i18n/use-translate'
import type { RunActivitySnapshot, RunDispatch, RunTask } from './run-activity-types'

export type RunStepState = 'done' | 'active' | 'wait' | 'todo'
export type RunStep = {
  key: string
  label: string
  state: RunStepState
  detail: string
  taskIds?: string[]
}
export type RunStatus =
  | 'planning'
  | 'review'
  | 'running'
  | 'needsYou'
  | 'blocked'
  | 'verify'
  | 'done'

export type RunTaskRowState = 'waiting' | 'running' | 'done' | 'failed' | 'blocked'
export type RunTaskRow = {
  id: string
  index: number
  label: string
  spec: string
  result: string
  agent: string | null
  handle: string | null
  state: RunTaskRowState
  detail: string
  since: string | null
  attempts: number
  /** Times a later check sent this Task's work back. */
  sentBack: number
  clarify: 'none' | 'open' | 'needsYou'
}

export type RunAgentRow = {
  key: string
  name: string
  role: 'coordinator' | 'worker'
  detail: string
  since: string | null
  handle: string | null
}

/** SQLite rows say `YYYY-MM-DD HH:MM:SS` in UTC; exposed ones are ISO. */
export function timeOf(value: string | null | undefined): number {
  if (!value) {
    return 0
  }
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const parsed = Date.parse(iso)
  return Number.isNaN(parsed) ? 0 : parsed
}

export function agentName(agent: string | null | undefined, fallback: string): string {
  if (!agent) {
    return fallback
  }
  return getAgentCatalog().find((entry) => entry.id === agent)?.label ?? agent
}

/** The title as the coordinator wrote it, stage tag included. */
export function rawTaskTitle(task: RunTask): string {
  return task.task_title?.trim() || task.display_name?.trim() || task.spec.split('\n')[0].trim()
}

const STAGE_TAG = /^[[【][^\]】]{1,40}[\]】]\s*/

/** The title without its leading stage tag; the stepper already shows the stage. */
export function taskLabel(task: RunTask): string {
  const title = rawTaskTitle(task)
  return title.replace(STAGE_TAG, '') || title
}

export function latestDispatchByTask(dispatches: RunDispatch[]): Map<string, RunDispatch> {
  const latest = new Map<string, RunDispatch>()
  for (const dispatch of dispatches) {
    latest.set(dispatch.task_id, dispatch)
  }
  return latest
}

function isStopped(snapshot: RunActivitySnapshot): boolean {
  return (
    snapshot.tasks.some((task) => task.status === 'failed' || task.status === 'blocked') ||
    [...latestDispatchByTask(snapshot.dispatches).values()].some(
      (dispatch) => dispatch.status === 'circuit_broken'
    )
  )
}

/** Stable signature of a Run's completed tasks; changes if new tasks are added or rerun. */
export function runCompletionSignature(snapshot: RunActivitySnapshot): string | null {
  if (snapshot.tasks.length === 0 || !snapshot.tasks.every((task) => task.status === 'completed')) {
    return null
  }
  return snapshot.tasks
    .map((task) => `${task.id}:${task.completed_at ?? ''}`)
    .sort()
    .join('|')
}

export function runStatus(snapshot: RunActivitySnapshot, accepted = false): RunStatus {
  const { tasks, dispatches, gates } = snapshot
  if (tasks.length === 0) {
    return 'planning'
  }
  if (tasks.every((task) => task.status === 'completed')) {
    return accepted ? 'done' : 'verify'
  }
  if (isStopped(snapshot)) {
    return 'blocked'
  }
  if (gates.some((gate) => gate.status === 'pending')) {
    return 'needsYou'
  }
  return dispatches.length === 0 ? 'review' : 'running'
}

function taskRowState(task: RunTask, dispatch: RunDispatch | undefined): RunTaskRowState {
  if (task.status === 'completed') {
    return 'done'
  }
  if (task.status === 'failed' || dispatch?.status === 'circuit_broken') {
    return 'failed'
  }
  if (task.status === 'blocked') {
    return 'blocked'
  }
  return task.status === 'dispatched' ? 'running' : 'waiting'
}

export function runTaskRows(snapshot: RunActivitySnapshot, t: Translate): RunTaskRow[] {
  const latest = latestDispatchByTask(snapshot.dispatches)
  const labels = new Map(snapshot.tasks.map((task) => [task.id, taskLabel(task)]))
  const sentBack = new Map<string, number>()
  for (const message of snapshot.messages) {
    const record = parseOrchestrationSendBack(message.payload)
    if (record) {
      sentBack.set(record.toTaskId, (sentBack.get(record.toTaskId) ?? 0) + 1)
    }
  }
  return snapshot.tasks.map((task, index) => {
    const dispatch = latest.get(task.id)
    const attempts = snapshot.dispatches.filter((d) => d.task_id === task.id).length
    const dispatchIds = new Set(
      snapshot.dispatches.filter((d) => d.task_id === task.id).map((d) => d.id)
    )
    const asking = snapshot.questions.some(
      (q) => q.status === 'pending' && dispatchIds.has(q.dispatch_id)
    )
    const gated = snapshot.gates.some((g) => g.status === 'pending' && g.task_id === task.id)
    const state = taskRowState(task, dispatch)
    const deps = parseDeps(task.deps)
      .map((id) => labels.get(id))
      .filter((label): label is string => Boolean(label))
    const detail =
      state === 'running'
        ? (readableProgress(dispatch?.progress_note) ??
          t('orchestration.run.task.working', 'Working…'))
        : state === 'failed' || state === 'blocked'
          ? (dispatch?.last_failure ?? '')
          : state === 'waiting' && deps.length > 0
            ? t('orchestration.run.task.after', 'After {{tasks}}', { tasks: deps.join(', ') })
            : ''
    return {
      id: task.id,
      index: index + 1,
      spec: task.spec.trim(),
      result: task.result?.trim() ?? '',
      label: labels.get(task.id) ?? task.id,
      agent: dispatch ? agentName(dispatch.agent, '') || null : null,
      handle: dispatch?.assignee_handle ?? null,
      state,
      detail,
      since: state === 'running' ? (dispatch?.dispatched_at ?? null) : null,
      attempts,
      sentBack: sentBack.get(task.id) ?? 0,
      clarify: gated ? 'needsYou' : asking ? 'open' : 'none'
    }
  })
}

/** Hosts also write machine states like `input_accepted` as progress; only prose is worth showing. */
export function readableProgress(note: string | null | undefined): string | null {
  const text = note?.trim()
  return text && !/^[a-z0-9]+(?:[_.-][a-z0-9]+)*$/.test(text) ? text : null
}

export function parseDeps(deps: string): string[] {
  try {
    const parsed: unknown = JSON.parse(deps)
    return Array.isArray(parsed) ? parsed.filter((d): d is string => typeof d === 'string') : []
  } catch {
    return []
  }
}

export function runAgentRows(
  snapshot: RunActivitySnapshot,
  t: Translate,
  status: RunStatus
): RunAgentRow[] {
  const rows: RunAgentRow[] = []
  if (status === 'planning' || status === 'running') {
    rows.push({
      key: 'coordinator',
      name: t('orchestration.run.coordinator', 'Coordinator'),
      role: 'coordinator',
      detail:
        status === 'planning'
          ? t('orchestration.run.agent.splitting', 'Splitting the request into tasks')
          : t('orchestration.run.agent.supervising', 'Supervising workers'),
      since: snapshot.run.created_at,
      handle: snapshot.run.coordinator_handle
    })
  }
  const labels = new Map(snapshot.tasks.map((task) => [task.id, taskLabel(task)]))
  const seen = new Set<string>()
  for (const dispatch of snapshot.dispatches) {
    const key = dispatch.agent ?? dispatch.assignee_handle ?? dispatch.id
    if (dispatch.status !== 'dispatched' || seen.has(key)) {
      continue
    }
    seen.add(key)
    rows.push({
      key: `worker:${key}`,
      name: agentName(dispatch.agent, t('orchestration.run.worker', 'Worker')),
      role: 'worker',
      detail: readableProgress(dispatch.progress_note) ?? labels.get(dispatch.task_id) ?? '',
      since: dispatch.dispatched_at ?? dispatch.created_at,
      handle: dispatch.assignee_handle
    })
  }
  return rows
}

export function formatElapsed(since: string | null, now: number): string {
  const start = timeOf(since)
  if (!start) {
    return ''
  }
  const seconds = Math.max(0, Math.floor((now - start) / 1000))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = String(seconds % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
