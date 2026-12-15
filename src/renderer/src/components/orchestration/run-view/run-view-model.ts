import { parseOrchestrationSendBack } from '../../../../../shared/orchestration/orchestration-send-back'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'
import type { Translate } from '@/i18n/use-translate'
import type { RunActivitySnapshot, RunDispatch, RunTask } from './run-activity-types'

export type RunStepState = 'done' | 'active' | 'wait' | 'todo'
export type RunStep = { key: string; label: string; state: RunStepState; detail: string }
export type RunStatus = 'planning' | 'review' | 'running' | 'needsYou' | 'blocked' | 'verify'

export type RunTaskRowState = 'waiting' | 'running' | 'done' | 'failed' | 'blocked'
export type RunTaskRow = {
  id: string
  index: number
  label: string
  agent: string | null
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
  busy: boolean
  detail: string
  since: string | null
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

export function taskLabel(task: RunTask): string {
  return task.task_title?.trim() || task.display_name?.trim() || task.spec.split('\n')[0].trim()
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

export function runStatus(snapshot: RunActivitySnapshot): RunStatus {
  const { tasks, dispatches, gates } = snapshot
  if (tasks.length === 0) {
    return 'planning'
  }
  if (tasks.every((task) => task.status === 'completed')) {
    return 'verify'
  }
  if (isStopped(snapshot)) {
    return 'blocked'
  }
  if (gates.some((gate) => gate.status === 'pending')) {
    return 'needsYou'
  }
  return dispatches.length === 0 ? 'review' : 'running'
}

function intakeStep(t: Translate, state: RunStepState): RunStep {
  return {
    key: 'intake',
    label: t('orchestration.run.step.intake', 'Confirm request'),
    state,
    detail:
      state === 'done'
        ? t('orchestration.run.step.confirmed', 'Confirmed')
        : t('orchestration.run.step.intakeActive', 'Talking it through with you')
  }
}

/** Before the chat creates its Run: the request is still being worked out in the chat. */
export function preRunSteps(t: Translate): RunStep[] {
  const todo = (key: string, label: string): RunStep => ({ key, label, state: 'todo', detail: '' })
  return [
    intakeStep(t, 'active'),
    todo('plan', t('orchestration.run.step.plan', 'Split tasks')),
    todo('confirm', t('orchestration.run.step.confirm', 'Confirm plan')),
    todo('execute', t('orchestration.run.step.execute', 'Build and test')),
    todo('accept', t('orchestration.run.step.accept', 'Accept'))
  ]
}

export function runSteps(snapshot: RunActivitySnapshot, t: Translate): RunStep[] {
  const status = runStatus(snapshot)
  const total = snapshot.tasks.length
  const done = snapshot.tasks.filter((task) => task.status === 'completed').length
  const planned = t('orchestration.run.step.planned', '{{count}} tasks', { count: total })
  const progress = t('orchestration.run.step.progress', '{{done}}/{{total}} done', { done, total })
  const execute: RunStepState =
    status === 'verify' ? 'done' : status === 'needsYou' || status === 'blocked' ? 'wait' : 'active'
  const executeDetail =
    status === 'blocked'
      ? t('orchestration.run.step.stopped', 'Stopped · {{progress}}', { progress })
      : status === 'needsYou'
        ? t('orchestration.run.step.waitingForYou', 'Waiting for you · {{progress}}', { progress })
        : progress
  const steps: Record<RunStatus, [RunStepState, RunStepState, RunStepState, RunStepState]> = {
    planning: ['active', 'todo', 'todo', 'todo'],
    review: ['done', 'wait', 'todo', 'todo'],
    running: ['done', 'done', execute, 'todo'],
    needsYou: ['done', 'done', execute, 'todo'],
    blocked: ['done', 'done', execute, 'todo'],
    verify: ['done', 'done', 'done', 'wait']
  }
  const [plan, confirm, run, accept] = steps[status]
  return [
    intakeStep(t, 'done'),
    {
      key: 'plan',
      label: t('orchestration.run.step.plan', 'Split tasks'),
      state: plan,
      detail:
        plan === 'active'
          ? t('orchestration.run.step.planning', 'Coordinator is splitting…')
          : planned
    },
    {
      key: 'confirm',
      label: t('orchestration.run.step.confirm', 'Confirm plan'),
      state: confirm,
      detail:
        confirm === 'wait'
          ? t('orchestration.run.step.confirmWait', 'Waiting for your go-ahead')
          : confirm === 'done'
            ? t('orchestration.run.step.confirmed', 'Confirmed')
            : ''
    },
    {
      key: 'execute',
      label: t('orchestration.run.step.execute', 'Build and test'),
      state: run,
      detail: run === 'todo' ? '' : executeDetail
    },
    {
      key: 'accept',
      label: t('orchestration.run.step.accept', 'Accept'),
      state: accept,
      detail:
        accept === 'wait' ? t('orchestration.run.step.verify', 'Waiting for you to verify') : ''
    }
  ]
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
        ? (dispatch?.progress_note ??
          dispatch?.stage ??
          t('orchestration.run.task.working', 'Working…'))
        : state === 'failed' || state === 'blocked'
          ? (dispatch?.last_failure ?? '')
          : state === 'waiting' && deps.length > 0
            ? t('orchestration.run.task.after', 'After {{tasks}}', { tasks: deps.join(', ') })
            : ''
    return {
      id: task.id,
      index: index + 1,
      label: labels.get(task.id) ?? task.id,
      agent: dispatch ? agentName(dispatch.agent, '') || null : null,
      state,
      detail,
      since: state === 'running' ? (dispatch?.dispatched_at ?? null) : null,
      attempts,
      sentBack: sentBack.get(task.id) ?? 0,
      clarify: gated ? 'needsYou' : asking ? 'open' : 'none'
    }
  })
}

export function parseDeps(deps: string): string[] {
  try {
    const parsed: unknown = JSON.parse(deps)
    return Array.isArray(parsed) ? parsed.filter((d): d is string => typeof d === 'string') : []
  } catch {
    return []
  }
}

export function runAgentRows(snapshot: RunActivitySnapshot, t: Translate): RunAgentRow[] {
  const status = runStatus(snapshot)
  const coordinator: RunAgentRow = {
    key: 'coordinator',
    name: t('orchestration.run.coordinator', 'Coordinator'),
    role: 'coordinator',
    busy: status === 'planning' || status === 'running',
    detail:
      status === 'planning'
        ? t('orchestration.run.agent.splitting', 'Splitting the request into tasks')
        : status === 'running'
          ? t('orchestration.run.agent.supervising', 'Supervising workers')
          : status === 'verify'
            ? t('orchestration.run.agent.accepted', 'Done, waiting for you to verify')
            : t('orchestration.run.agent.waiting', 'Waiting for you'),
    since: status === 'planning' ? snapshot.run.created_at : null
  }
  const labels = new Map(snapshot.tasks.map((task) => [task.id, taskLabel(task)]))
  const byAgent = new Map<string, RunDispatch[]>()
  for (const dispatch of snapshot.dispatches) {
    const key = dispatch.agent ?? dispatch.assignee_handle ?? dispatch.id
    byAgent.set(key, [...(byAgent.get(key) ?? []), dispatch])
  }
  const workers = [...byAgent.entries()].map(([key, list]): RunAgentRow => {
    const active = list.find((dispatch) => dispatch.status === 'dispatched')
    const finished = list.filter((dispatch) => dispatch.status === 'completed').length
    return {
      key,
      name: agentName(list[0].agent, t('orchestration.run.worker', 'Worker')),
      role: 'worker',
      busy: Boolean(active),
      detail: active
        ? (active.progress_note ?? labels.get(active.task_id) ?? '')
        : t('orchestration.run.agent.finished', '{{count}} tasks done', { count: finished }),
      since: active?.dispatched_at ?? null
    }
  })
  return [coordinator, ...workers]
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
