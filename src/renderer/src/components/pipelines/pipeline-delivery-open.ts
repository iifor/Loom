import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PipelineDelivery } from '../../../../shared/pipelines/pipeline-delivery'
import { openExistingStructuredSession } from '@/lib/agent-session/open/open-existing-structured-session'
import { botHostTarget } from '@/lib/bot-hosts'
import { openOrchestrationRunTab } from '@/lib/orchestration/orchestration-run-tab'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'

/** False when the workspace is no longer in this window's list. */
export function openDeliveryWorkspace({ workspace }: PipelineDelivery): boolean {
  return workspace !== null && Boolean(activateAndRevealWorkspace(workspace.key))
}

/** The stages and agents at work, in the delivery's workspace. */
export function openDeliveryCollaboration(delivery: PipelineDelivery): boolean {
  const { workspace, sessionId } = delivery
  if (!workspace || !sessionId || !openDeliveryWorkspace(delivery)) {
    return false
  }
  openOrchestrationRunTab(workspace.key, { coordinatorSessionId: sessionId })
  return true
}

export async function openDeliveryChat(
  hostId: ExecutionHostId,
  delivery: PipelineDelivery
): Promise<boolean> {
  const { workspace, sessionId } = delivery
  if (!workspace || !sessionId) {
    return false
  }
  const outcome = await openExistingStructuredSession(
    { workspaceId: workspace.key, sessionId },
    {
      target: botHostTarget(hostId),
      initialize: () => openDeliveryWorkspace(delivery),
      present: () => undefined
    }
  )
  return outcome === 'activated'
}
