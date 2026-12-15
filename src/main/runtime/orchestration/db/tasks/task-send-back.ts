import { OrchestrationError } from '../../orchestration-error'
import type { DecisionGateRow, MessageRow, TaskRow } from '../orchestration-records'
import type { OrchestrationDb } from '../orchestration-db'
import { runLifecycleWriteTransaction } from '../lifecycle-write-transaction-runner'
import { unmetTaskDependencies } from '../../coordinator/dispatch/task-dispatch-refusal'
import {
  ORCHESTRATION_SEND_BACK_KIND,
  parseOrchestrationSendBack,
  type OrchestrationSendBackRecord
} from '../../../../../shared/orchestration/orchestration-send-back'

const SEND_BACK_SAVEPOINT = 'task_send_back'

export type TaskSendBackInput = {
  /** The Task whose check failed, such as a test. */
  fromTaskId: string
  /** The Task whose work must be redone, such as the implementation. */
  toTaskId: string
  reason: string
  /** Send-backs allowed for the target before the next one asks the user instead. */
  maxRounds: number
  coordinator: string
  /** The Run the caller coordinates; both Tasks must be in it. */
  runId: string
}

export type TaskSendBackOutcome = {
  record: OrchestrationSendBackRecord
  message: MessageRow
  to: TaskRow
  from: TaskRow
  gate?: DecisionGateRow
}

function requireRunTask(db: OrchestrationDb, id: string, runId?: string): TaskRow {
  const task = db.getTask(id)
  if (!task || (runId !== undefined && task.run_id !== runId)) {
    throw new OrchestrationError('task_not_found', `Task ${id} was not found in this Run.`, {
      taskId: id,
      effectsApplied: false
    })
  }
  return task
}

/** Earlier send-backs of a Task, oldest first. */
export function listTaskSendBacks(
  db: OrchestrationDb,
  runId: string,
  toTaskId?: string
): OrchestrationSendBackRecord[] {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: selects the TEXT payload column only.
  const rows = db.db
    .prepare(
      `SELECT payload FROM messages
       WHERE run_id = ? AND delivery_contract = 'audit_only'
         AND json_valid(payload) AND json_extract(payload, '$.kind') = ?
         AND (? IS NULL OR json_extract(payload, '$.toTaskId') = ?)
       ORDER BY sequence`
    )
    .all(runId, ORCHESTRATION_SEND_BACK_KIND, toTaskId ?? null, toTaskId ?? null) as {
    payload: string
  }[]
  return rows.flatMap((row) => parseOrchestrationSendBack(row.payload) ?? [])
}

function appendSendBackToSpec(
  db: OrchestrationDb,
  task: TaskRow,
  record: OrchestrationSendBackRecord
) {
  const note = `\n\n=== SENT BACK (round ${record.round} of ${record.maxRounds}) by Task ${record.fromTaskId} ===\n${record.reason}\nFix this, keep the rest of the task as specified, and report what changed.`
  db.db.prepare('UPDATE tasks SET spec = ? WHERE id = ?').run(task.spec + note, task.id)
}

function addDependency(db: OrchestrationDb, task: TaskRow, depId: string): void {
  const deps: string[] = JSON.parse(task.deps)
  if (!deps.includes(depId)) {
    db.db
      .prepare('UPDATE tasks SET deps = ? WHERE id = ?')
      .run(JSON.stringify([...deps, depId]), task.id)
  }
}

/**
 * Send a settled Task's work back for another round because a later check failed.
 * Within the limit the target reopens and the checking Task waits on it again; past the
 * limit Loom opens a decision gate on the target so the coordinator asks the user.
 */
export function sendBackTask(db: OrchestrationDb, input: TaskSendBackInput): TaskSendBackOutcome {
  const reason = input.reason.trim()
  if (!reason) {
    throw new OrchestrationError('invalid_argument', 'A send-back needs a --reason.', {
      effectsApplied: false
    })
  }
  if (input.fromTaskId === input.toTaskId) {
    throw new OrchestrationError('invalid_argument', 'A Task cannot be sent back to itself.', {
      effectsApplied: false
    })
  }
  return runLifecycleWriteTransaction(db.db, SEND_BACK_SAVEPOINT, () => {
    const from = requireRunTask(db, input.fromTaskId, input.runId)
    const to = requireRunTask(db, input.toTaskId, input.runId)
    if (to.status !== 'completed' && to.status !== 'failed') {
      throw new OrchestrationError(
        'task_not_startable',
        `Task ${to.id} is ${to.status}; only a completed or failed Task can be sent back.`,
        { taskId: to.id, effectsApplied: false }
      )
    }
    const round = listTaskSendBacks(db, from.run_id, to.id).length + 1
    const escalated = round > input.maxRounds
    let gate: DecisionGateRow | undefined
    const record: OrchestrationSendBackRecord = {
      kind: ORCHESTRATION_SEND_BACK_KIND,
      fromTaskId: from.id,
      toTaskId: to.id,
      round,
      maxRounds: input.maxRounds,
      reason,
      outcome: escalated ? 'escalated' : 'reopened'
    }
    if (escalated) {
      gate = db.createGate({
        taskId: to.id,
        question: `Task ${to.id} was sent back ${input.maxRounds} times and still fails Task ${from.id}: ${reason}\nHow should we continue?`,
        options: ['Adjust the plan', 'Use another agent', 'Stop and let me look']
      })
      record.gateId = gate.id
    } else {
      appendSendBackToSpec(db, to, record)
      db.updateTaskStatus(to.id, unmetTaskDependencies(db, to).length > 0 ? 'pending' : 'ready')
      addDependency(db, from, to.id)
      if (from.status !== 'pending') {
        db.updateTaskStatus(from.id, 'pending')
      }
    }
    const message = db.insertMessage({
      from: input.coordinator,
      to: `run:${from.run_id}`,
      runId: from.run_id,
      subject: escalated
        ? `Send-back limit reached for ${to.id}`
        : `Sent ${to.id} back (round ${round})`,
      body: reason,
      type: 'status',
      deliveryContract: 'audit_only',
      payload: JSON.stringify(record)
    })
    return {
      record,
      message,
      to: requireRunTask(db, to.id),
      from: requireRunTask(db, from.id),
      gate
    }
  })
}
