import React, { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { useRunActivity } from './use-run-activity'
import { RunViewBody } from './RunViewBody'
import { useCoordinatorRun } from './use-coordinator-run'
import { CollaborationPreRunView } from './CollaborationPreRunView'
import { useCollaborationFlows } from '@/lib/orchestration/use-collaboration-flows'
import { readCollaborationSessionFlow } from '@/lib/orchestration/collaboration-session-flow'
import { collaborationStageRows } from './collaboration-stage-rows'

const TICK_MS = 1000

function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(timer)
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
  const choice = useCollaborationFlows(worktreeId)
  const shown = runId ?? found
  if (!shown) {
    const flow =
      (coordinatorSessionId ? readCollaborationSessionFlow(coordinatorSessionId) : null) ??
      choice.defaultFlow
    return (
      <CollaborationPreRunView
        flowName={flow.name}
        stages={collaborationStageRows(flow, choice.available, t)}
      />
    )
  }
  return <RunActivityTab key={shown} runId={shown} runtimeEnvironmentId={runtimeEnvironmentId} />
}

function RunActivityTab({
  runId,
  runtimeEnvironmentId
}: {
  runId: string
  runtimeEnvironmentId: string | null | undefined
}): React.JSX.Element {
  const t = useTranslate()
  const state = useRunActivity(runtimeEnvironmentId, runId)
  const now = useNow()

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
  const answerInChat = (): void => {
    if (!coordinator) {
      return
    }
    const target = runtimeTargetForOwnerEnvironment(runtimeEnvironmentId ?? null)
    void callRuntimeRpc(target, 'terminal.focus', {
      terminal: coordinator,
      navigation: 'host'
    }).catch(() => {
      toast.error(t('orchestration.run.focusFailed', 'The coordinator chat is no longer open'))
    })
  }

  return <RunViewBody snapshot={state.snapshot} now={now} onAnswerInChat={answerInChat} />
}
