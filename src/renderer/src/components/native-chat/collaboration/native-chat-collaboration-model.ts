import type {
  RunActivitySnapshot,
  RunDispatch,
  RunGate,
  RunQuestion,
  RunTask,
  RunTaskStatus
} from '@/components/orchestration/run-view/run-activity-types'

export type CollaborationDagTask = {
  id: string
  title: string
  spec: string
  status: RunTaskStatus
  deps: readonly string[]
  agent: string | null
  progressNote: string | null
  lastFailure: string | null
  result: string | null
  completedAt: string | null
}

export type CollaborationPendingGate = {
  id: string
  taskId: string
  question: string
  options: readonly string[]
}

export type NativeChatCollaborationView = {
  runId: string
  objective: string
  tasks: readonly CollaborationDagTask[]
  completedCount: number
  runningCount: number
  failedCount: number
  pendingGates: readonly CollaborationPendingGate[]
  pendingQuestions: readonly RunQuestion[]
  sendBackCount: number
  distinctAgents: readonly string[]
  awaitingPlanApproval: boolean
  allCompleted: boolean
  completionSignature: string
}

function parseJsonStringList(raw: string): string[] {
  const trimmed = raw.trim()
  if (!trimmed) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    }
  } catch {
    // Fall back to comma-separated text when deps/options are plain strings.
  }
  return trimmed
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
}

function latestDispatchByTask(dispatches: readonly RunDispatch[]): Map<string, RunDispatch> {
  const map = new Map<string, RunDispatch>()
  for (const dispatch of dispatches) {
    const existing = map.get(dispatch.task_id)
    if (!existing || dispatch.created_at >= existing.created_at) {
      map.set(dispatch.task_id, dispatch)
    }
  }
  return map
}

function toDagTask(task: RunTask, dispatch: RunDispatch | undefined): CollaborationDagTask {
  return {
    id: task.id,
    title: task.display_name?.trim() || task.task_title?.trim() || task.id,
    spec: task.spec,
    status: task.status,
    deps: parseJsonStringList(task.deps),
    agent: dispatch?.agent ?? null,
    progressNote: dispatch?.progress_note ?? null,
    lastFailure: dispatch?.last_failure ?? null,
    result: task.result,
    completedAt: task.completed_at
  }
}

function toPendingGate(gate: RunGate): CollaborationPendingGate {
  return {
    id: gate.id,
    taskId: gate.task_id,
    question: gate.question,
    options: parseJsonStringList(gate.options)
  }
}

export function buildNativeChatCollaborationView(
  snapshot: RunActivitySnapshot
): NativeChatCollaborationView {
  const dispatches = latestDispatchByTask(snapshot.dispatches)
  const tasks = snapshot.tasks.map((task) => toDagTask(task, dispatches.get(task.id)))
  const completedCount = tasks.filter((t) => t.status === 'completed').length
  const runningCount = tasks.filter((t) => t.status === 'dispatched').length
  const failedCount = tasks.filter((t) => t.status === 'failed').length
  const pendingGates = snapshot.gates.filter((g) => g.status === 'pending').map(toPendingGate)
  const pendingQuestions = snapshot.questions.filter((q) => q.status === 'pending')
  const sendBackCount = snapshot.messages.filter(
    (message) => message.type === 'send_back' || message.type === 'task_send_back'
  ).length
  const distinctAgents = Array.from(
    new Set(tasks.map((task) => task.agent).filter((agent): agent is string => agent !== null))
  )
  const awaitingPlanApproval =
    tasks.length > 0 &&
    completedCount === 0 &&
    runningCount === 0 &&
    failedCount === 0 &&
    pendingGates.length === 0 &&
    pendingQuestions.length === 0
  const allCompleted =
    tasks.length > 0 &&
    completedCount === tasks.length &&
    pendingGates.length === 0 &&
    pendingQuestions.length === 0
  const completionSignature = tasks.map((t) => `${t.id}:${t.completedAt ?? ''}`).join('|')
  return {
    runId: snapshot.run.id,
    objective: snapshot.run.objective,
    tasks,
    completedCount,
    runningCount,
    failedCount,
    pendingGates,
    pendingQuestions,
    sendBackCount,
    distinctAgents,
    awaitingPlanApproval,
    allCompleted,
    completionSignature
  }
}
