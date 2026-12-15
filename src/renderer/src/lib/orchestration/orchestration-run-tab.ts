import { useAppStore } from '@/store/index'
import { openWorkspaceEditorItem } from '@/store/slices/editor/tabs/workspace-editor-item'
import { translate } from '@/i18n/i18n'
import { captureWorktreeOperationGenerationSnapshot } from '../workspace/ownership/worktree-operation-generation'
import { resolveWorktreeOperationRoute } from '../workspace/ownership/worktree-operation-route'

/** A known Run, or the chat that coordinates one (its Run may not exist yet). */
export type OrchestrationRunTabSource = { runId: string } | { coordinatorSessionId: string }

export function orchestrationRunTabId(
  worktreeId: string,
  source: OrchestrationRunTabSource
): string {
  return 'runId' in source
    ? `${worktreeId}::orchestration-run@${source.runId}`
    : `${worktreeId}::orchestration-run@session:${source.coordinatorSessionId}`
}

/** Open (or focus) the collaboration view in a workspace tab, optionally in a given group. */
export function openOrchestrationRunTab(
  worktreeId: string,
  source: OrchestrationRunTabSource,
  targetGroupId?: string
): void {
  const state = useAppStore.getState()
  const id = orchestrationRunTabId(worktreeId, source)
  const label = translate('orchestration.run.tabTitle', 'Collaboration')
  if (state.openFiles.some((file) => file.id === id)) {
    openWorkspaceEditorItem(state, id, worktreeId, label, 'orchestration-run')
    return
  }
  const route = resolveWorktreeOperationRoute(state, worktreeId)
  if (!route) {
    return
  }
  state.openFile(
    {
      filePath: id,
      relativePath: label,
      worktreeId,
      runtimeEnvironmentId: route.runtimeEnvironmentId,
      language: 'plaintext',
      operationProvenance: {
        generation: captureWorktreeOperationGenerationSnapshot(route),
        ownershipProjection: 'explicit'
      },
      mode: 'orchestration-run',
      ...('runId' in source
        ? { orchestrationRunId: source.runId }
        : { orchestrationCoordinatorSessionId: source.coordinatorSessionId })
    },
    { reopenId: id, preview: false, targetGroupId }
  )
}

/** Open the collaboration view for a chat in a new split to the right of that chat's tab. */
export function openCollaborationBesideChat(
  worktreeId: string,
  chatTabId: string,
  coordinatorSessionId: string
): void {
  const state = useAppStore.getState()
  const source = { coordinatorSessionId }
  if (state.openFiles.some((file) => file.id === orchestrationRunTabId(worktreeId, source))) {
    openOrchestrationRunTab(worktreeId, source)
    return
  }
  const chatGroupId = state.unifiedTabsByWorktree[worktreeId]?.find(
    (tab) => tab.id === chatTabId
  )?.groupId
  const targetGroupId = chatGroupId
    ? (state.createEmptySplitGroup(worktreeId, chatGroupId, 'right') ?? undefined)
    : undefined
  openOrchestrationRunTab(worktreeId, source, targetGroupId)
}
