import { defineFixture } from '../../../component-fixtures/component-fixture'
import type {
  RunActivitySnapshot,
  RunDispatch,
  RunGate,
  RunQuestion,
  RunTask
} from './run-activity-types'
import type { CollaborationFlow } from '../../../../../shared/orchestration/collaboration-flow'
import { RunViewBody } from './RunViewBody'

const flow: CollaborationFlow = {
  id: 'standard',
  name: 'Standard',
  description: '',
  coordination: '',
  stages: ['Implement', 'Test'].map((name) => ({
    id: name.toLowerCase(),
    name,
    agent: 'coordinator',
    fallback: 'coordinator',
    instructions: '',
    doneCriteria: '',
    sendBackTo: null,
    maxSendBacks: 2
  }))
}

const NOW = Date.parse('2026-12-14T10:24:00Z')
const at = (minute: number, second = 0): string =>
  new Date(Date.parse('2026-12-14T10:00:00Z') + (minute * 60 + second) * 1000).toISOString()

const run = {
  id: 'run_demo',
  objective: 'Move the orchestration entry into the workspace + menu',
  coordinator_handle: 'term_coordinator',
  created_at: at(0),
  updated_at: at(20)
}

function task(id: string, title: string, status: RunTask['status'], deps: string[] = []): RunTask {
  return {
    id,
    task_title: title,
    display_name: null,
    spec:
      {
        t1: 'Remove the collaboration shortcut from the sidebar. Keep existing runs accessible from history.',
        t2: 'Add Collaboration to the workspace + menu and open the launcher when selected.',
        t3: 'Check both light and dark themes and verify keyboard navigation.'
      }[id] ?? title,
    status,
    deps: JSON.stringify(deps),
    result:
      status === 'completed' && id === 't1'
        ? 'Removed the sidebar entry and verified history access remains intact.\nSidebarNav.tsx +2 -24, pnpm tc:web passes.'
        : null,
    created_at: at(2),
    completed_at: status === 'completed' ? at(10) : null
  }
}

function dispatch(
  id: string,
  taskId: string,
  agent: string,
  status: RunDispatch['status'],
  extra: Partial<RunDispatch> = {}
): RunDispatch {
  return {
    id,
    task_id: taskId,
    status,
    agent,
    stage: null,
    assignee_handle: `term_${agent}`,
    failure_count: 0,
    last_failure: null,
    progress_note: null,
    progress_updated_at: null,
    created_at: at(3),
    dispatched_at: at(3),
    completed_at: status === 'dispatched' ? null : at(9),
    ...extra
  }
}

const question: RunQuestion = {
  message_id: 'msg_q1',
  dispatch_id: 'd2',
  asker_handle: 'term_codex',
  status: 'answered',
  answer_body: 'Put it last. It is rarely used and must not push common agents down.',
  created_at: at(6),
  answered_at: at(6, 40)
}

const gate: RunGate = {
  id: 'gate_1',
  task_id: 't2',
  question:
    'When the coordinator tests its own work, should the launcher warn that it takes longer?',
  options: JSON.stringify(['Show a hint', 'No hint']),
  status: 'pending',
  resolution: null,
  created_at: at(12),
  resolved_at: null
}

const messages: RunActivitySnapshot['messages'] = [
  {
    id: 'msg_q1',
    sequence: 1,
    from_handle: 'term_codex',
    to_handle: 'term_coordinator',
    subject: 'question',
    body: 'The + menu is long. Should the new entry go above the agent list or at the end?',
    type: 'question',
    payload: null,
    created_at: at(6)
  },
  {
    id: 'msg_done1',
    sequence: 2,
    from_handle: 'term_codex',
    to_handle: 'term_coordinator',
    subject: 'done',
    body: 'Removed the sidebar entry.\nSidebarNav.tsx +2 −24, tc:web passes.\nChecked light and dark themes across split and full-width viewports.\nVerified keyboard navigation and history submenu entry.\nNo regressions in existing workspace shortcuts.',
    type: 'worker_done',
    payload: null,
    created_at: at(9)
  },
  {
    id: 'msg_sendback1',
    sequence: 3,
    from_handle: 'term_coordinator',
    to_handle: 'run:run_demo',
    subject: 'Sent t1 back (round 1)',
    body: '',
    type: 'status',
    payload: JSON.stringify({
      kind: 'send_back',
      fromTaskId: 't3',
      toTaskId: 't1',
      round: 1,
      maxRounds: 2,
      reason: 'The screenshot test still opens the removed sidebar entry and fails.',
      outcome: 'reopened'
    }),
    created_at: at(11)
  }
]

const tasks = (s1: RunTask['status'], s2: RunTask['status'], s3: RunTask['status']): RunTask[] => [
  task('t1', '[Implement] Remove the sidebar entry', s1),
  task('t2', '[Implement] Add the menu entry and launcher', s2),
  task('t3', '[Test] Test independently', s3, ['t1', 't2'])
]

const snapshots: Record<string, RunActivitySnapshot> = {
  planning: {
    run,
    tasks: [],
    dispatches: [],
    questions: [],
    gates: [],
    messages: []
  },
  review: {
    run,
    tasks: tasks('pending', 'pending', 'pending'),
    dispatches: [],
    questions: [],
    gates: [],
    messages: []
  },
  executing: {
    run,
    tasks: tasks('completed', 'dispatched', 'pending'),
    dispatches: [
      dispatch('d1', 't1', 'codex', 'completed'),
      dispatch('d2', 't2', 'codex', 'dispatched', {
        dispatched_at: at(10),
        progress_note: 'Running pnpm tc:web',
        progress_updated_at: at(23)
      })
    ],
    questions: [question],
    gates: [gate],
    messages
  },
  blocked: {
    run,
    tasks: tasks('completed', 'failed', 'pending'),
    dispatches: [
      dispatch('d1', 't1', 'codex', 'completed'),
      dispatch('d2', 't2', 'codex', 'failed', {
        last_failure: 'fixtures:shot: no fixture matches orchestration/OrchestrationLauncher'
      }),
      dispatch('d3', 't2', 'codex', 'circuit_broken', {
        created_at: at(14),
        dispatched_at: at(14),
        completed_at: at(16),
        last_failure: 'Same error as the previous attempt.'
      })
    ],
    questions: [question],
    gates: [],
    messages
  },
  verify: {
    run,
    tasks: tasks('completed', 'completed', 'completed'),
    dispatches: [
      dispatch('d1', 't1', 'codex', 'completed'),
      dispatch('d2', 't2', 'codex', 'completed'),
      dispatch('d3', 't3', 'antigravity', 'completed', {
        created_at: at(15),
        dispatched_at: at(15),
        completed_at: at(20)
      })
    ],
    questions: [question],
    gates: [{ ...gate, status: 'resolved', resolution: 'Show a hint', resolved_at: at(13) }],
    messages
  }
}

const shot = (
  key: string,
  options: { known?: boolean; accepted?: boolean; width?: number } = {}
) => {
  const { known = true, accepted = false, width = 1280 } = options
  return defineFixture({
    width,
    render: () => (
      <div className="h-[760px]">
        <RunViewBody
          snapshot={snapshots[key]}
          now={NOW}
          flow={known ? flow : null}
          accepted={accepted}
          onAnswerInChat={() => {}}
          onFocusAgent={() => {}}
          onSendToCoordinator={known ? () => 'sent' : undefined}
        />
      </div>
    )
  })
}

export const planning = shot('planning')
export const review = shot('review')
// Opened from history: no flow and no chat to send to.
export const executingFromHistory = shot('executing', { known: false })
export const executing = shot('executing')
export const executingNarrow = shot('executing', { width: 780 })
export const blocked = shot('blocked')
export const verify = shot('verify')
export const done = shot('verify', { accepted: true })
