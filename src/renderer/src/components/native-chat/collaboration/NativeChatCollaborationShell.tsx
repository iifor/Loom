import React from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { useCoordinatorRun } from '@/components/orchestration/run-view/use-coordinator-run'
import { useRunActivity } from '@/components/orchestration/run-view/use-run-activity'
import { sendToCoordinatorChat } from '@/components/orchestration/run-view/coordinator-chat-message'
import {
  isCollaborationSessionPending,
  readCollaborationRunAccepted,
  rememberCollaborationRunAccepted,
  subscribeCollaborationSessionPending
} from '@/lib/orchestration/collaboration-session-flow'
import { useCollaborationFlows } from '@/lib/orchestration/use-collaboration-flows'
import { NativeChatViewTabContext } from '../pane/ownership/native-chat-view-memory'
import { buildNativeChatCollaborationView } from './native-chat-collaboration-model'
import { NativeChatDockTranscript } from '../pane/dock/NativeChatDock'
import { NativeChatCollaborationBar } from './NativeChatCollaborationBar'
import { NativeChatCollaborationDrawer } from './NativeChatCollaborationDrawer'
import { NativeChatCollaborationInlineCard } from './NativeChatCollaborationInlineCard'

export function NativeChatCollaborationShell({
  transport,
  children
}: {
  transport: { sessionId: string; runtimeEnvironmentId?: string | null }
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const { sessionId, runtimeEnvironmentId } = transport
  const runId = useCoordinatorRun(runtimeEnvironmentId, sessionId)
  const pending = React.useSyncExternalStore(
    subscribeCollaborationSessionPending,
    () => isCollaborationSessionPending(sessionId),
    () => false
  )
  if (!runId) {
    if (!pending) {
      return <NativeChatDockTranscript>{children}</NativeChatDockTranscript>
    }
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div
          data-native-chat-collaboration-bar=""
          className="flex h-8 shrink-0 items-center gap-2 border-b border-border bg-muted/40 px-3 text-xs"
        >
          <span className="size-2 shrink-0 animate-pulse rounded-full bg-status-info" aria-hidden />
          <span className="truncate font-medium text-foreground">
            {t(
              'components.native-chat.collaboration.barPlanning',
              'Collaborating · Analyzing codebase and drafting plan…'
            )}
          </span>
        </div>
        <NativeChatDockTranscript>{children}</NativeChatDockTranscript>
      </div>
    )
  }
  return (
    <ActiveCollaborationShell
      key={runId}
      runId={runId}
      sessionId={sessionId}
      runtimeEnvironmentId={runtimeEnvironmentId}
    >
      {children}
    </ActiveCollaborationShell>
  )
}

function ActiveCollaborationShell({
  runId,
  sessionId,
  runtimeEnvironmentId,
  children
}: {
  runId: string
  sessionId: string
  runtimeEnvironmentId: string | null | undefined
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const viewTab = React.useContext(NativeChatViewTabContext)
  const { available: availableAgents } = useCollaborationFlows(viewTab?.worktreeId ?? null)
  const activity = useRunActivity(runtimeEnvironmentId, runId)
  const [drawerOpen, setDrawerOpen] = React.useState(false)
  const [planConfirmed, setPlanConfirmed] = React.useState(false)
  const [resolvingGateId, setResolvingGateId] = React.useState<string | null>(null)
  const [acceptedSignature, setAcceptedSignature] = React.useState<string | null>(() =>
    readCollaborationRunAccepted(runId)
  )

  const view = React.useMemo(
    () => (activity.kind === 'ready' ? buildNativeChatCollaborationView(activity.snapshot) : null),
    [activity]
  )

  if (!view || view.tasks.length === 0) {
    return <NativeChatDockTranscript>{children}</NativeChatDockTranscript>
  }

  const accepted =
    view.allCompleted &&
    acceptedSignature !== null &&
    acceptedSignature === view.completionSignature

  // Once the user accepts a finished collaboration, hide the chrome so the chat returns to normal.
  if (accepted && !drawerOpen) {
    return <NativeChatDockTranscript>{children}</NativeChatDockTranscript>
  }

  const handleResolveGate = async (gateId: string, answer: string): Promise<void> => {
    setResolvingGateId(gateId)
    try {
      const target = runtimeTargetForOwnerEnvironment(runtimeEnvironmentId ?? null)
      await callRuntimeRpc(target, 'orchestration.gateResolve', {
        id: gateId,
        resolution: answer
      })
      toast.success(t('components.native-chat.collaboration.decisionSent', 'Decision submitted'))
    } catch {
      sendToCoordinatorChat({
        sessionId,
        runtimeEnvironmentId,
        text: `[Gate ${gateId}] ${answer}`
      })
    } finally {
      setResolvingGateId(null)
    }
  }

  const handleSteerTask = (taskId: string, instruction: string): void => {
    sendToCoordinatorChat({
      sessionId,
      runtimeEnvironmentId,
      text: `[Steer ${taskId}] ${instruction}`
    })
    toast.success(
      t('components.native-chat.collaboration.steerSent', 'Steering note sent to coordinator')
    )
  }

  const handleRetryTask = (taskId: string, agentOverride?: string): void => {
    const suffix = agentOverride ? ` Use agent ${agentOverride}.` : ''
    sendToCoordinatorChat({
      sessionId,
      runtimeEnvironmentId,
      text: `[Retry ${taskId}] Please retry this task.${suffix}`
    })
    toast.success(
      t('components.native-chat.collaboration.retrySent', 'Retry request sent to coordinator')
    )
  }

  const handleConfirmPlan = (agentOverrides: Record<string, string>): void => {
    const pairs = Object.entries(agentOverrides).map(([id, agent]) => `${id} -> ${agent}`)
    const text =
      pairs.length > 0
        ? `Confirmed. Start executing the plan with these agent overrides: ${pairs.join(', ')}.`
        : 'Confirmed. Start executing the plan.'
    sendToCoordinatorChat({ sessionId, runtimeEnvironmentId, text })
    setPlanConfirmed(true)
    toast.success(t('components.native-chat.collaboration.planConfirmedToast', 'Plan confirmed'))
  }

  const handleAdjustPlan = (feedback: string): void => {
    sendToCoordinatorChat({
      sessionId,
      runtimeEnvironmentId,
      text: `[Adjust plan] ${feedback}`
    })
    toast.success(t('components.native-chat.collaboration.planAdjustToast', 'Plan adjustment sent'))
  }

  const handleAcceptRun = (): void => {
    rememberCollaborationRunAccepted(view.runId, view.completionSignature)
    setAcceptedSignature(view.completionSignature)
    setDrawerOpen(false)
    toast.success(t('components.native-chat.collaboration.acceptedToast', 'Collaboration accepted'))
  }

  const handleOpenDiff = (): void => {
    const store = useAppStore.getState()
    store.setRightSidebarTab('source-control')
    store.setRightSidebarOpen(true)
  }

  const handleSendBackRun = (feedback: string, targetTaskId?: string): void => {
    const prefix = targetTaskId
      ? `[Acceptance feedback -> ${targetTaskId}]`
      : '[Acceptance feedback]'
    sendToCoordinatorChat({
      sessionId,
      runtimeEnvironmentId,
      text: `${prefix} ${feedback}`
    })
    toast.success(
      t('components.native-chat.collaboration.sendBackToast', 'Feedback sent to coordinator')
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <NativeChatCollaborationBar
        view={view}
        accepted={accepted}
        drawerOpen={drawerOpen}
        onToggleDrawer={() => setDrawerOpen((prev) => !prev)}
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <NativeChatDockTranscript>{children}</NativeChatDockTranscript>
          <NativeChatCollaborationInlineCard
            view={view}
            accepted={accepted}
            planConfirmed={planConfirmed}
            availableAgents={availableAgents}
            resolvingGateId={resolvingGateId}
            onConfirmPlan={handleConfirmPlan}
            onAdjustPlan={handleAdjustPlan}
            onResolveGate={(gateId, answer) => void handleResolveGate(gateId, answer)}
            onAcceptRun={handleAcceptRun}
            onOpenDiff={handleOpenDiff}
            onSendBackRun={handleSendBackRun}
          />
        </div>
        {drawerOpen ? (
          <NativeChatCollaborationDrawer
            tasks={view.tasks}
            availableAgents={availableAgents}
            onSteerTask={handleSteerTask}
            onRetryTask={handleRetryTask}
            onClose={() => setDrawerOpen(false)}
          />
        ) : null}
      </div>
    </div>
  )
}
