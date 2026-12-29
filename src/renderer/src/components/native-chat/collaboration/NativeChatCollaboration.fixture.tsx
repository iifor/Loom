import { defineFixture } from '../../../component-fixtures/component-fixture'
import { NativeChatCollaborationBar } from './NativeChatCollaborationBar'
import { NativeChatCollaborationDrawer } from './NativeChatCollaborationDrawer'
import { NativeChatCollaborationInlineCard } from './NativeChatCollaborationInlineCard'
import type { NativeChatCollaborationView } from './native-chat-collaboration-model'

const RUNNING_VIEW: NativeChatCollaborationView = {
  runId: 'run-fixture-1',
  objective: 'Refactor refund state machine and add approval modal',
  tasks: [
    {
      id: 't1',
      title: 'T1 · 退款状态机与类型契约',
      spec: 'Define RefundState transitions and shared schemas.',
      status: 'completed',
      deps: [],
      agent: 'codex',
      progressNote: 'Typecheck passed',
      lastFailure: null,
      result: 'Landed refund-state-machine.ts',
      completedAt: '2026-12-29T02:00:00Z'
    },
    {
      id: 't2',
      title: 'T2 · 退款审批 API 与幂等测试',
      spec: 'Implement idempotent refund approval endpoint.',
      status: 'dispatched',
      deps: ['t1'],
      agent: 'codex',
      progressNote: 'Running unit tests for partial refunds…',
      lastFailure: null,
      result: null,
      completedAt: null
    },
    {
      id: 't3',
      title: 'T3 · 管理后台退款审批弹窗 UI',
      spec: 'Build RefundApprovalModal using shadcn primitives.',
      status: 'dispatched',
      deps: ['t1'],
      agent: 'claude',
      progressNote: 'Polishing disabled submit state',
      lastFailure: null,
      result: null,
      completedAt: null
    },
    {
      id: 't4',
      title: 'T4 · 独立交叉验收',
      spec: 'Run check:changed and review full diff.',
      status: 'pending',
      deps: ['t2', 't3'],
      agent: 'gemini',
      progressNote: null,
      lastFailure: null,
      result: null,
      completedAt: null
    }
  ],
  completedCount: 1,
  runningCount: 2,
  failedCount: 0,
  pendingGates: [],
  pendingQuestions: [],
  sendBackCount: 0,
  distinctAgents: ['codex', 'claude', 'gemini'],
  awaitingPlanApproval: false,
  allCompleted: false,
  completionSignature: 't1:done'
}

const PLAN_GATE_VIEW: NativeChatCollaborationView = {
  ...RUNNING_VIEW,
  tasks: RUNNING_VIEW.tasks.map((task) => ({
    ...task,
    status: 'pending' as const,
    progressNote: null,
    completedAt: null
  })),
  completedCount: 0,
  runningCount: 0,
  awaitingPlanApproval: true,
  allCompleted: false,
  completionSignature: ''
}

const GATE_VIEW: NativeChatCollaborationView = {
  ...RUNNING_VIEW,
  tasks: RUNNING_VIEW.tasks.map((task) =>
    task.id === 't2' ? { ...task, status: 'blocked' as const } : task
  ),
  pendingGates: [
    {
      id: 'gate-1',
      taskId: 't2',
      question: '部分退款时，优惠券分摊金额是否允许按比例退回？',
      options: ['按比例退回实付金额（推荐）', '仅支持整单全退']
    }
  ]
}

const ACCEPTANCE_VIEW: NativeChatCollaborationView = {
  ...RUNNING_VIEW,
  tasks: RUNNING_VIEW.tasks.map((task) => ({
    ...task,
    status: 'completed' as const,
    result:
      task.result ??
      (task.id === 't4'
        ? 'pnpm check:changed passed (14 unit tests, 0 lint warnings). Verified modal submit debounce.'
        : 'Implemented and verified against shared contract.'),
    completedAt: '2026-12-29T02:10:00Z'
  })),
  completedCount: 4,
  runningCount: 0,
  sendBackCount: 1,
  distinctAgents: ['codex', 'claude', 'gemini'],
  allCompleted: true,
  completionSignature: 't1:done|t2:done|t3:done|t4:done'
}

export const runningWithDrawer = defineFixture({
  width: 760,
  render: () => (
    <div className="flex h-[380px] flex-col bg-background">
      <NativeChatCollaborationBar
        view={RUNNING_VIEW}
        accepted={false}
        drawerOpen
        onToggleDrawer={() => {}}
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex-1 p-4 text-xs text-muted-foreground">NativeChat transcript area…</div>
        <NativeChatCollaborationDrawer
          tasks={RUNNING_VIEW.tasks}
          availableAgents={['claude', 'codex', 'gemini']}
          onSteerTask={() => {}}
          onRetryTask={() => {}}
          onClose={() => {}}
        />
      </div>
    </div>
  )
})

export const planGate = defineFixture({
  width: 720,
  render: () => (
    <div className="flex h-[360px] flex-col bg-background">
      <NativeChatCollaborationBar
        view={PLAN_GATE_VIEW}
        accepted={false}
        drawerOpen={false}
        onToggleDrawer={() => {}}
      />
      <div className="flex-1" />
      <NativeChatCollaborationInlineCard
        view={PLAN_GATE_VIEW}
        accepted={false}
        planConfirmed={false}
        availableAgents={['claude', 'codex', 'gemini']}
        resolvingGateId={null}
        onConfirmPlan={() => {}}
        onAdjustPlan={() => {}}
        onResolveGate={() => {}}
        onAcceptRun={() => {}}
        onOpenDiff={() => {}}
        onSendBackRun={() => {}}
      />
    </div>
  )
})

export const decisionGate = defineFixture({
  width: 720,
  render: () => (
    <div className="flex h-[320px] flex-col bg-background">
      <NativeChatCollaborationBar
        view={GATE_VIEW}
        accepted={false}
        drawerOpen={false}
        onToggleDrawer={() => {}}
      />
      <div className="flex-1" />
      <NativeChatCollaborationInlineCard
        view={GATE_VIEW}
        accepted={false}
        planConfirmed
        availableAgents={['claude', 'codex', 'gemini']}
        resolvingGateId={null}
        onConfirmPlan={() => {}}
        onAdjustPlan={() => {}}
        onResolveGate={() => {}}
        onAcceptRun={() => {}}
        onOpenDiff={() => {}}
        onSendBackRun={() => {}}
      />
    </div>
  )
})

export const readyForAcceptance = defineFixture({
  width: 720,
  render: () => (
    <div className="flex h-[320px] flex-col bg-background">
      <NativeChatCollaborationBar
        view={ACCEPTANCE_VIEW}
        accepted={false}
        drawerOpen={false}
        onToggleDrawer={() => {}}
      />
      <div className="flex-1" />
      <NativeChatCollaborationInlineCard
        view={ACCEPTANCE_VIEW}
        accepted={false}
        planConfirmed
        availableAgents={['claude', 'codex', 'gemini']}
        resolvingGateId={null}
        onConfirmPlan={() => {}}
        onAdjustPlan={() => {}}
        onResolveGate={() => {}}
        onAcceptRun={() => {}}
        onOpenDiff={() => {}}
        onSendBackRun={() => {}}
      />
    </div>
  )
})
