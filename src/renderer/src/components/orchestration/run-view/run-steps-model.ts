import { escapeRegex } from '../../../../../shared/text/regex-escaping'
import type { CollaborationFlow } from '../../../../../shared/orchestration/collaboration-flow'
import type { Translate } from '@/i18n/use-translate'
import type { RunActivitySnapshot, RunTask } from './run-activity-types'
import {
  latestDispatchByTask,
  runStatus,
  rawTaskTitle,
  type RunStatus,
  type RunStep,
  type RunStepState
} from './run-view-model'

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

export function planStepLabel(t: Translate): string {
  return t('orchestration.run.step.planAndConfirm', 'Split and confirm plan')
}

function acceptStep(t: Translate, state: RunStepState): RunStep {
  return {
    key: 'accept',
    label: t('orchestration.run.step.accept', 'Accept'),
    state,
    detail:
      state === 'done'
        ? t('orchestration.run.step.accepted', 'Accepted')
        : state === 'wait'
          ? t('orchestration.run.step.verify', 'Waiting for you to verify')
          : ''
  }
}

/** Before the chat creates its Run: the same steps as the Run, with only the request under way. */
export function preRunSteps(flow: CollaborationFlow, t: Translate): RunStep[] {
  const todo = (key: string, label: string): RunStep => ({ key, label, state: 'todo', detail: '' })
  return [
    intakeStep(t, 'active'),
    todo('plan', planStepLabel(t)),
    ...flow.stages.map((stage) => todo(`stage:${stage.id}`, stage.name)),
    acceptStep(t, 'todo')
  ]
}

/** The flow stage a Task does: the bracketed stage name its title starts with, else its stage's instructions in its spec. */
export function taskStageId(task: RunTask, flow: CollaborationFlow): string | null {
  const title = rawTaskTitle(task).toLocaleLowerCase()
  const named = flow.stages.find((stage) => {
    const name = stage.name.trim().toLocaleLowerCase()
    return Boolean(name) && new RegExp(`^[[【]\\s*${escapeRegex(name)}\\s*[\\]】]`).test(title)
  })
  if (named) {
    return named.id
  }
  return (
    flow.stages.find(
      (stage) => stage.instructions.trim() && task.spec.includes(stage.instructions.trim())
    )?.id ?? null
  )
}

type StageWork = { tasks: RunTask[]; started: boolean }

function stageState(
  work: StageWork,
  snapshot: RunActivitySnapshot,
  laterStarted: boolean,
  status: RunStatus
): RunStepState {
  const { tasks } = work
  if (tasks.length === 0) {
    return laterStarted || status === 'verify' || status === 'done' ? 'done' : 'todo'
  }
  if (tasks.every((task) => task.status === 'completed')) {
    return 'done'
  }
  const latest = latestDispatchByTask(snapshot.dispatches)
  const stopped = tasks.some(
    (task) =>
      task.status === 'failed' ||
      task.status === 'blocked' ||
      latest.get(task.id)?.status === 'circuit_broken' ||
      snapshot.gates.some((gate) => gate.status === 'pending' && gate.task_id === task.id)
  )
  if (stopped) {
    return 'wait'
  }
  return work.started ? 'active' : 'todo'
}

/** The Run's steps: request, plan, each flow stage its Tasks are matched to, acceptance. */
export function runSteps(
  snapshot: RunActivitySnapshot,
  flow: CollaborationFlow | null,
  t: Translate,
  status = runStatus(snapshot)
): RunStep[] {
  const total = snapshot.tasks.length
  const plan: RunStep = {
    key: 'plan',
    label: planStepLabel(t),
    state: status === 'planning' ? 'active' : status === 'review' ? 'wait' : 'done',
    detail:
      status === 'planning'
        ? t('orchestration.run.step.planning', 'Coordinator is splitting…')
        : status === 'review'
          ? t('orchestration.run.step.planWait', '{{count}} tasks · waiting for your go-ahead', {
              count: total
            })
          : t('orchestration.run.step.planned', '{{count}} tasks', { count: total })
  }
  return [
    intakeStep(t, 'done'),
    plan,
    ...workSteps(snapshot, flow, status, t),
    acceptStep(t, status === 'done' ? 'done' : status === 'verify' ? 'wait' : 'todo')
  ]
}

function executeLabel(t: Translate): string {
  return t('orchestration.run.step.execute', 'Build and test')
}

function progressDetail(
  tasks: RunTask[],
  state: RunStepState,
  status: RunStatus,
  t: Translate
): string {
  if (state === 'todo' || tasks.length === 0) {
    return ''
  }
  const done = tasks.filter((task) => task.status === 'completed').length
  const progress = t('orchestration.run.step.progress', '{{done}}/{{total}} done', {
    done,
    total: tasks.length
  })
  if (state !== 'wait') {
    return progress
  }
  return status === 'needsYou'
    ? t('orchestration.run.step.waitingForYou', 'Waiting for you · {{progress}}', { progress })
    : t('orchestration.run.step.stopped', 'Stopped · {{progress}}', { progress })
}

function workSteps(
  snapshot: RunActivitySnapshot,
  flow: CollaborationFlow | null,
  status: RunStatus,
  t: Translate
): RunStep[] {
  const pending = status === 'planning' || status === 'review'
  const started = new Set(snapshot.dispatches.map((dispatch) => dispatch.task_id))
  const byStage = new Map<string, RunTask[]>()
  for (const task of snapshot.tasks) {
    const stageId = flow ? taskStageId(task, flow) : null
    if (stageId) {
      byStage.set(stageId, [...(byStage.get(stageId) ?? []), task])
    }
  }
  // Tasks the flow does not explain leave one step for all the work, as before flows existed.
  if (!flow?.stages.length || (!pending && byStage.size === 0)) {
    const all: StageWork = {
      tasks: snapshot.tasks,
      started: snapshot.tasks.some((task) => started.has(task.id))
    }
    const progress = stageState(all, snapshot, false, status)
    const state = pending ? 'todo' : progress === 'todo' ? 'active' : progress
    return [
      {
        key: 'execute',
        taskIds: snapshot.tasks.map((task) => task.id),
        label: executeLabel(t),
        state,
        detail: progressDetail(snapshot.tasks, state, status, t)
      }
    ]
  }
  const works = flow.stages.map((stage): StageWork => {
    const tasks = byStage.get(stage.id) ?? []
    return { tasks, started: tasks.some((task) => started.has(task.id)) }
  })
  return flow.stages.map((stage, index) => {
    const laterStarted = works.slice(index + 1).some((work) => work.started)
    const state = pending ? 'todo' : stageState(works[index], snapshot, laterStarted, status)
    return {
      key: `stage:${stage.id}`,
      label: stage.name,
      taskIds: works[index].tasks.map((task) => task.id),
      state,
      detail: progressDetail(works[index].tasks, state, status, t)
    }
  })
}
