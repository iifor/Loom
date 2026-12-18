import React, { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store/index'
import { resolveWorktreeOperationRoute } from '@/lib/workspace/ownership/worktree-operation-route'
import { findIndexedRepoOwnerForHost } from '@/lib/workspace/ownership/repo-owner-index'
import { selectKnownWorktreeById } from '@/store/workspaces/selection/known-worktree-selection'
import { isFolderRepo } from '../../../../../shared/repository/repo-kind'
import { toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { useRunActivity } from './use-run-activity'
import { RunViewBody } from './RunViewBody'
import { useCoordinatorRun, useRunCoordinatorSession } from './use-coordinator-run'
import { CollaborationPreRunView } from './CollaborationPreRunView'
import { useCollaborationFlows } from '@/lib/orchestration/use-collaboration-flows'
import {
  readCollaborationRunAccepted,
  readCollaborationRunFlow,
  readCollaborationSessionFlow,
  rememberCollaborationRunAccepted,
  rememberCollaborationRunFlow
} from '@/lib/orchestration/collaboration-session-flow'
import type { CollaborationFlow } from '../../../../../shared/orchestration/collaboration-flow'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { parseLoomSessionAddress } from '../../../../../shared/agent-session/identity/loom-session-address'
import { sendToCoordinatorChat } from './coordinator-chat-message'
import { collaborationStageRows } from './collaboration-stage-rows'
import { runCompletionSignature } from './run-view-model'

const TICK_MS = 1000

function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    return installWindowVisibilityInterval({
      run: () => setNow(Date.now()),
      intervalMs: TICK_MS
    })
  }, [])
  return now
}

/** A collaboration tab: a known Run, or the Run its chat creates once the request is confirmed. */
export function OrchestrationRunTab({
  runId,
  coordinatorSessionId,
  runtimeEnvironmentId,
  worktreeId
}: {
  runId: string | undefined
  coordinatorSessionId: string | undefined
  runtimeEnvironmentId: string | null | undefined
  worktreeId: string
}): React.JSX.Element {
  const t = useTranslate()
  const found = useCoordinatorRun(runtimeEnvironmentId, runId ? undefined : coordinatorSessionId)
  const historySession = useRunCoordinatorSession(
    runtimeEnvironmentId,
    coordinatorSessionId ? undefined : runId
  )
  const choice = useCollaborationFlows(worktreeId)
  const shown = runId ?? found
  const sessionFlow = coordinatorSessionId
    ? readCollaborationSessionFlow(coordinatorSessionId)
    : null
  useEffect(() => {
    const flow =
      found && coordinatorSessionId ? readCollaborationSessionFlow(coordinatorSessionId) : null
    if (found && flow) {
      rememberCollaborationRunFlow(found, flow)
    }
  }, [found, coordinatorSessionId])
  if (!shown) {
    const flow = sessionFlow ?? choice.defaultFlow
    return (
      <CollaborationPreRunView
        flow={flow}
        stages={collaborationStageRows(flow, choice.available, t)}
        onManageFlows={() => {
          const state = useAppStore.getState()
          state.openSettingsTarget({ pane: 'orchestration', repoId: null })
          state.openSettingsPage()
        }}
      />
    )
  }
  const flow = sessionFlow ?? readCollaborationRunFlow(shown)
  return (
    <RunActivityTab
      key={JSON.stringify([runtimeEnvironmentId, shown])}
      runId={shown}
      flow={flow}
      coordinatorSessionId={coordinatorSessionId ?? historySession}
      runtimeEnvironmentId={runtimeEnvironmentId}
      worktreeId={worktreeId}
    />
  )
}

function RunActivityTab({
  runId,
  flow,
  coordinatorSessionId,
  runtimeEnvironmentId,
  worktreeId
}: {
  runId: string
  flow: CollaborationFlow | null
  /** The coordinating chat, known when the tab opened beside it; replies are sent there. */
  coordinatorSessionId: string | undefined
  runtimeEnvironmentId: string | null | undefined
  worktreeId: string
}): React.JSX.Element {
  const t = useTranslate()
  const state = useRunActivity(runtimeEnvironmentId, runId)
  const now = useNow()
  const [acceptedSignature, setAcceptedSignature] = useState<string | null>(() =>
    readCollaborationRunAccepted(runId)
  )

  const changesPath = useAppStore((store) => {
    if (!acceptedSignature) {
      return null
    }
    const route = resolveWorktreeOperationRoute(store, worktreeId)
    if (!route || route.runtimeEnvironmentId !== (runtimeEnvironmentId ?? null)) {
      return null
    }
    const host =
      route.executionHostId ??
      (runtimeEnvironmentId ? toRuntimeExecutionHostId(runtimeEnvironmentId) : 'local')
    const worktree = selectKnownWorktreeById(store, worktreeId, host)
    const repo = worktree && findIndexedRepoOwnerForHost(store.repos, worktree.repoId, host)
    return worktree && repo && !isFolderRepo(repo) ? worktree.path : null
  })
  if (state.kind === 'loading') {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        <LoadingSpinner className="size-4" />
        {t('orchestration.run.loading', 'Loading collaboration…')}
      </div>
    )
  }
  if (state.kind === 'error') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
        <p className="text-sm font-medium">
          {t('orchestration.run.loadFailed', 'Could not load this collaboration')}
        </p>
        <p className="text-xs text-muted-foreground">{state.message}</p>
      </div>
    )
  }

  const coordinator = state.snapshot.run.coordinator_handle
  const target = runtimeTargetForOwnerEnvironment(runtimeEnvironmentId ?? null)
  const focusTerminal = (handle: string | null | undefined, errorText: string): void => {
    if (!handle) {
      toast.error(errorText)
      return
    }
    void callRuntimeRpc(target, 'terminal.focus', {
      terminal: handle,
      navigation: 'host'
    }).catch(() => toast.error(errorText))
  }
  const focusStructuredSession = (sessionId: string): void => {
    void activateAiVaultStructuredSession(
      { structuredSession: { workspaceId: worktreeId, sessionId } },
      undefined,
      target
    )
  }
  const answerInChat = (): void => {
    const sessionId = coordinatorSessionId ?? parseLoomSessionAddress(coordinator)
    if (sessionId) {
      focusStructuredSession(sessionId)
      return
    }
    focusTerminal(
      coordinator,
      t('orchestration.run.focusFailed', 'The coordinator chat is no longer open')
    )
  }
  const focusAgent = (handle: string): void => {
    if (handle === coordinator && coordinatorSessionId) {
      focusStructuredSession(coordinatorSessionId)
      return
    }
    const sessionId = parseLoomSessionAddress(handle)
    if (sessionId) {
      focusStructuredSession(sessionId)
      return
    }
    focusTerminal(
      handle,
      handle === coordinator
        ? t('orchestration.run.focusFailed', 'The coordinator chat is no longer open')
        : t('orchestration.run.focusAgentFailed', 'That agent session is no longer open')
    )
  }

  const sendToCoordinator = coordinatorSessionId
    ? (text: string) =>
        sendToCoordinatorChat({ sessionId: coordinatorSessionId, runtimeEnvironmentId, text })
    : undefined
  const completionSignature = runCompletionSignature(state.snapshot)
  const accepted = completionSignature !== null && acceptedSignature === completionSignature
  const acceptRun = (): void => {
    if (!completionSignature) {
      return
    }
    rememberCollaborationRunAccepted(runId, completionSignature)
    setAcceptedSignature(completionSignature)
  }

  return (
    <RunViewBody
      runtimeEnvironmentId={runtimeEnvironmentId}
      snapshot={state.snapshot}
      now={now}
      flow={flow}
      accepted={accepted}
      onAccept={acceptRun}
      onViewChanges={
        changesPath
          ? () =>
              useAppStore
                .getState()
                .openAllDiffs(worktreeId, changesPath, undefined, undefined, undefined, {
                  runtimeEnvironmentId
                })
          : undefined
      }
      onAnswerInChat={answerInChat}
      onFocusAgent={focusAgent}
      onSendToCoordinator={sendToCoordinator}
    />
  )
}
