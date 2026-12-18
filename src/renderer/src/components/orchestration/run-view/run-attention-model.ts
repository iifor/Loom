import type { Translate } from '@/i18n/use-translate'
import type { RunActivitySnapshot } from './run-activity-types'
import { latestDispatchByTask, runStatus, taskLabel, timeOf } from './run-view-model'

/** The one thing the Run needs from the user now, most urgent first. */
export type RunAttention =
  | {
      kind: 'gate'
      key: string
      task: string
      question: string
      options: string[]
      keys: string[]
      index: number
    }
  | {
      kind: 'blocked'
      taskId: string
      key: string
      task: string
      reason: string
      handle: string | null
    }
  | { kind: 'plan'; key: string; count: number }
  | {
      kind: 'verify'
      key: string
      count: number
      results: { taskId: string; task: string; result: string }[]
    }

function gateOptions(options: string): string[] {
  try {
    const parsed: unknown = JSON.parse(options)
    return Array.isArray(parsed) ? parsed.map((option) => String(option)).filter(Boolean) : []
  } catch {
    return []
  }
}

export function runAttention(
  snapshot: RunActivitySnapshot,
  accepted = false,
  selectedKey?: string
): RunAttention | null {
  const labels = new Map(snapshot.tasks.map((task) => [task.id, taskLabel(task)]))
  const gates = snapshot.gates
    .filter((gate) => gate.status === 'pending')
    .sort((a, b) => timeOf(a.created_at) - timeOf(b.created_at))
  const current = gates.find((gate) => `gate:${gate.id}` === selectedKey) ?? gates[0]
  if (current) {
    return {
      kind: 'gate',
      key: `gate:${current.id}`,
      task: labels.get(current.task_id) ?? '',
      question: current.question,
      options: gateOptions(current.options),
      keys: gates.map((gate) => `gate:${gate.id}`),
      index: gates.indexOf(current)
    }
  }
  const status = runStatus(snapshot, accepted)
  if (status === 'blocked') {
    const latest = latestDispatchByTask(snapshot.dispatches)
    const task = snapshot.tasks.find(
      (candidate) =>
        candidate.status === 'failed' ||
        candidate.status === 'blocked' ||
        latest.get(candidate.id)?.status === 'circuit_broken'
    )
    if (task) {
      const attempts = snapshot.dispatches.filter((dispatch) => dispatch.task_id === task.id)
      const failure = attempts
        .slice(attempts.findLastIndex((dispatch) => dispatch.status === 'completed') + 1)
        .map((dispatch) => dispatch.last_failure?.trim())
        .find(Boolean)
      return {
        kind: 'blocked',
        taskId: task.id,
        key: `blocked:${task.id}:${latest.get(task.id)?.id ?? ''}`,
        task: taskLabel(task),
        reason: failure ?? '',
        handle: latest.get(task.id)?.assignee_handle ?? null
      }
    }
  }
  if (status === 'review') {
    return { kind: 'plan', key: 'plan', count: snapshot.tasks.length }
  }
  if (status === 'verify') {
    return {
      kind: 'verify',
      key: 'verify',
      count: snapshot.tasks.length,
      results: snapshot.tasks.map((task) => ({
        taskId: task.id,
        task: taskLabel(task),
        result: task.result?.trim() ?? ''
      }))
    }
  }
  return null
}

/** The message the coordinator receives when the user answers a question, named by its Task when it has one. */
export function gateReply(
  gate: { task: string; question: string },
  answer: string,
  t: Translate
): string {
  return gate.task
    ? t(
        'orchestration.run.needsYou.gateReply',
        'About "{{task}}": {{question}}\nMy answer: {{answer}}',
        { task: gate.task, question: gate.question, answer }
      )
    : t('orchestration.run.needsYou.gateReplyNoTask', '{{question}}\nMy answer: {{answer}}', {
        question: gate.question,
        answer
      })
}
