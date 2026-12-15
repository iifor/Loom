import { createHash } from 'node:crypto'
import type { OrchestrationDb } from '../orchestration-db'
import type {
  DispatchStatus,
  MessagePriority,
  MessageType,
  QuestionStatus
} from '../orchestration-records'
import { exposeUtcTimestamp } from '../utc-timestamp'

/** One attempt at a Task as a Run view shows it; authority fields (tokens, hashes, panes) stay out. */
export type RunDispatchActivity = {
  id: string
  task_id: string
  status: DispatchStatus
  agent: string | null
  worker_state: string | null
  stage: string | null
  worktree_id: string | null
  assignee_handle: string | null
  creator_handle: string | null
  creator_dispatch_id: string | null
  retry_of_dispatch_id: string | null
  follow_up_of_dispatch_id: string | null
  depth: number
  failure_count: number
  last_failure: string | null
  termination_reason: string | null
  progress_note: string | null
  progress_updated_at: string | null
  created_at: string
  dispatched_at: string | null
  completed_at: string | null
}

export type RunQuestionActivity = {
  message_id: string
  dispatch_id: string
  asker_handle: string
  status: QuestionStatus
  answer_message_id: string | null
  answer_body: string | null
  told: 'unanswered' | 'dropped' | null
  created_at: string
  answered_at: string | null
  closed_at: string | null
}

export type RunMessageActivity = {
  id: string
  sequence: number
  from_handle: string
  to_handle: string
  subject: string
  body: string
  type: MessageType
  priority: MessagePriority
  thread_id: string | null
  reply_to: string | null
  payload: string | null
  created_at: string
  delivered_at: string | null
}

export const RUN_MESSAGES_DEFAULT_LIMIT = 200
export const RUN_MESSAGES_MAX_LIMIT = 500

const DISPATCH_SQL = `SELECT d.id, d.task_id, d.status,
  CASE WHEN json_valid(w.start_options) THEN json_extract(w.start_options, '$.agent') END AS agent,
  w.state AS worker_state, w.stage, w.worktree_id, d.assignee_handle, d.creator_handle,
  d.creator_dispatch_id, d.retry_of_dispatch_id, d.follow_up_of_dispatch_id, d.depth,
  d.failure_count, d.last_failure, d.termination_reason, d.progress_note, d.progress_updated_at,
  d.created_at, d.dispatched_at, d.completed_at
FROM dispatch_contexts d LEFT JOIN worker_dispatches w ON w.dispatch_id = d.id
WHERE d.run_id = ? ORDER BY d.rowid`

const QUESTION_SQL = `SELECT message_id, dispatch_id, asker_handle, status, answer_message_id,
  answer_body, told, created_at, answered_at, closed_at
FROM question_threads WHERE run_id = ? ORDER BY created_at, message_id`

const MESSAGE_SQL = `SELECT id, sequence, from_handle, to_handle, subject, body, type, priority,
  thread_id, reply_to, payload, created_at, delivered_at
FROM messages WHERE run_id = ? AND sequence > ? ORDER BY sequence ASC LIMIT ?`

// Each part changes when anything a Run view draws changes; heartbeats leave messages' max alone.
const SIGNATURE_SQL = `SELECT
  (SELECT COALESCE(MAX(sequence), 0) FROM messages WHERE run_id = ?1 AND type != 'heartbeat') AS mail,
  (SELECT group_concat(id || status || COALESCE(completed_at, ''), ',') FROM tasks WHERE run_id = ?1) AS tasks,
  (SELECT group_concat(d.id || d.status || COALESCE(d.progress_updated_at, '') || COALESCE(w.state, '')
     || COALESCE(w.stage, ''), ',')
   FROM dispatch_contexts d LEFT JOIN worker_dispatches w ON w.dispatch_id = d.id
   WHERE d.run_id = ?1) AS dispatches,
  (SELECT group_concat(message_id || status, ',') FROM question_threads WHERE run_id = ?1) AS questions,
  (SELECT group_concat(id || status, ',') FROM decision_gates WHERE run_id = ?1) AS gates`

function utc(value: string | null): string | null {
  return exposeUtcTimestamp(value)
}

function text(row: Record<string, unknown>, key: string): string {
  const value = row[key]
  return typeof value === 'string' ? value : ''
}

function nullableText(row: Record<string, unknown>, key: string): string | null {
  const value = row[key]
  return typeof value === 'string' ? value : null
}

function count(row: Record<string, unknown>, key: string): number {
  const value = row[key]
  return typeof value === 'number' ? value : 0
}

export function listRunDispatches(db: OrchestrationDb, runId: string): RunDispatchActivity[] {
  return db.db
    .prepare(DISPATCH_SQL)
    .all(runId)
    .map((row) => ({
      id: text(row, 'id'),
      task_id: text(row, 'task_id'),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: dispatch_contexts.status is CHECK-constrained to DispatchStatus.
      status: text(row, 'status') as DispatchStatus,
      agent: nullableText(row, 'agent'),
      worker_state: nullableText(row, 'worker_state'),
      stage: nullableText(row, 'stage'),
      worktree_id: nullableText(row, 'worktree_id'),
      assignee_handle: nullableText(row, 'assignee_handle'),
      creator_handle: nullableText(row, 'creator_handle'),
      creator_dispatch_id: nullableText(row, 'creator_dispatch_id'),
      retry_of_dispatch_id: nullableText(row, 'retry_of_dispatch_id'),
      follow_up_of_dispatch_id: nullableText(row, 'follow_up_of_dispatch_id'),
      depth: count(row, 'depth'),
      failure_count: count(row, 'failure_count'),
      last_failure: nullableText(row, 'last_failure'),
      termination_reason: nullableText(row, 'termination_reason'),
      progress_note: nullableText(row, 'progress_note'),
      progress_updated_at: utc(nullableText(row, 'progress_updated_at')),
      created_at: utc(text(row, 'created_at')) ?? '',
      dispatched_at: utc(nullableText(row, 'dispatched_at')),
      completed_at: utc(nullableText(row, 'completed_at'))
    }))
}

export function listRunQuestions(
  db: OrchestrationDb,
  runId: string,
  status?: QuestionStatus
): RunQuestionActivity[] {
  return db.db
    .prepare(QUESTION_SQL)
    .all(runId)
    .map((row) => {
      const told = nullableText(row, 'told')
      return {
        message_id: text(row, 'message_id'),
        dispatch_id: text(row, 'dispatch_id'),
        asker_handle: text(row, 'asker_handle'),
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: question_threads.status only holds QuestionStatus values.
        status: text(row, 'status') as QuestionStatus,
        answer_message_id: nullableText(row, 'answer_message_id'),
        answer_body: nullableText(row, 'answer_body'),
        told: told === 'unanswered' || told === 'dropped' ? told : null,
        created_at: utc(text(row, 'created_at')) ?? '',
        answered_at: utc(nullableText(row, 'answered_at')),
        closed_at: utc(nullableText(row, 'closed_at'))
      }
    })
    .filter((question) => status === undefined || question.status === status)
}

/** Oldest first after `afterSequence`, so a view appends pages and resumes from the last one. */
export function readRunMessagesPage(
  db: OrchestrationDb,
  runId: string,
  afterSequence = 0,
  limit = RUN_MESSAGES_DEFAULT_LIMIT
): { messages: RunMessageActivity[]; hasMore: boolean; nextAfter: number } {
  const size = Math.max(1, Math.min(Math.floor(limit), RUN_MESSAGES_MAX_LIMIT))
  const rows = db.db.prepare(MESSAGE_SQL).all(runId, afterSequence, size + 1)
  const hasMore = rows.length > size
  const messages = rows.slice(0, size).map((row) => ({
    id: text(row, 'id'),
    sequence: count(row, 'sequence'),
    from_handle: text(row, 'from_handle'),
    to_handle: text(row, 'to_handle'),
    subject: text(row, 'subject'),
    body: text(row, 'body'),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: messages.type is CHECK-constrained to MESSAGE_TYPES.
    type: text(row, 'type') as MessageType,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: messages.priority is CHECK-constrained to MessagePriority.
    priority: text(row, 'priority') as MessagePriority,
    thread_id: nullableText(row, 'thread_id'),
    reply_to: nullableText(row, 'reply_to'),
    payload: nullableText(row, 'payload'),
    created_at: utc(text(row, 'created_at')) ?? '',
    delivered_at: utc(nullableText(row, 'delivered_at'))
  }))
  return {
    messages,
    hasMore,
    nextAfter: messages.at(-1)?.sequence ?? afterSequence
  }
}

/** Equal while nothing a Run view draws has changed. */
export function readRunActivityRevision(db: OrchestrationDb, runId: string): string {
  const row = db.db.prepare(SIGNATURE_SQL).get(runId) ?? {}
  const parts = ['mail', 'tasks', 'dispatches', 'questions', 'gates'].map((key) =>
    String(row[key] ?? '')
  )
  return createHash('sha256').update(parts.join('\n')).digest('base64url').slice(0, 16)
}
