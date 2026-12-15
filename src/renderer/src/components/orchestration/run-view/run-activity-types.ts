/** What the Run view reads from orchestration.runShow/taskList/dispatchList/questionList/gateList/runMessages. */

export type RunInfo = {
  id: string
  objective: string
  coordinator_handle: string | null
  created_at: string
  updated_at: string
}

export type RunTaskStatus = 'pending' | 'ready' | 'dispatched' | 'completed' | 'failed' | 'blocked'

export type RunTask = {
  id: string
  task_title: string | null
  display_name: string | null
  spec: string
  status: RunTaskStatus
  deps: string
  result: string | null
  created_at: string
  completed_at: string | null
}

export type RunDispatch = {
  id: string
  task_id: string
  status: 'pending' | 'dispatched' | 'completed' | 'failed' | 'circuit_broken'
  agent: string | null
  stage: string | null
  assignee_handle: string | null
  failure_count: number
  last_failure: string | null
  progress_note: string | null
  progress_updated_at: string | null
  created_at: string
  dispatched_at: string | null
  completed_at: string | null
}

export type RunQuestion = {
  message_id: string
  dispatch_id: string
  asker_handle: string
  status: 'pending' | 'answered' | 'closed'
  answer_body: string | null
  created_at: string
  answered_at: string | null
}

export type RunGate = {
  id: string
  task_id: string
  question: string
  options: string
  status: 'pending' | 'resolved' | 'timeout'
  resolution: string | null
  created_at: string
  resolved_at: string | null
}

export type RunMessage = {
  id: string
  sequence: number
  from_handle: string
  to_handle: string
  subject: string
  body: string
  type: string
  /** JSON; a send-back record for the audit-only send-back messages. */
  payload: string | null
  created_at: string
}

export type RunActivitySnapshot = {
  run: RunInfo
  tasks: RunTask[]
  dispatches: RunDispatch[]
  questions: RunQuestion[]
  gates: RunGate[]
  messages: RunMessage[]
}
