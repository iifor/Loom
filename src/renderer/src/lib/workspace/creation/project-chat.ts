import { readAgentLaunchPreferencesForWorkspace } from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'
import { useAppStore } from '@/store'
import { pickTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-selection'
import {
  NATIVE_CHAT_AGENTS,
  isNativeChatAgent
} from '../../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import { getRepoMainWorktreeId } from '../../../../../shared/worktree/id'
import { readDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import { getSuggestedCreatureName } from '@/components/sidebar/workspace-creation/naming/worktree-name-suggestions'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import type { WorkspaceCreationTarget } from './project-host-workspace-target'
import { beginBackgroundWorktreePreparation } from './worktree-creation-flow'

export function openProjectChat({
  repo,
  repoId,
  hostId,
  projectId,
  projectHostSetupId
}: WorkspaceCreationTarget): boolean {
  const state = useAppStore.getState()
  const { settings } = state
  const { defaultTuiAgent: preferred, disabledTuiAgents } = readAgentLaunchPreferencesForWorkspace(
    state,
    { kind: 'git-worktree', repoId, executionHostId: hostId }
  )
  const detected = readDetectedAgentsForWorktree(state, getRepoMainWorktreeId(repo))
  const agent =
    pickTuiAgent(
      preferred === 'blank' ? null : preferred,
      detected?.filter(isNativeChatAgent) ?? NATIVE_CHAT_AGENTS,
      disabledTuiAgents
    ) ?? pickTuiAgent(null, NATIVE_CHAT_AGENTS, disabledTuiAgents)
  if (!agent) {
    return false
  }
  const id = beginBackgroundWorktreePreparation(
    {
      repoId,
      executionHostId: hostId,
      workspaceRunContext: {
        kind: 'workspace-run',
        projectId,
        hostId,
        projectHostSetupId,
        repoId,
        path: repo.path
      },
      name: getSuggestedCreatureName(selectWorktreesByRepo(state)),
      nameWasGenerated: true,
      setupDecision: 'inherit',
      hookPreparation: { executionHostId: hostId },
      telemetrySource: 'sidebar',
      agent,
      agentLaunchRoute: 'structured-native-chat',
      pendingFirstAgentMessageRename: settings?.autoRenameBranchFromWork === true,
      note: '',
      startupPlan: null,
      quickPrompt: '',
      quickTelemetry: null
    },
    true
  )
  const unsubscribe = useAppStore.subscribe((next) => {
    const entry = next.pendingWorktreeCreations[id]
    if (entry?.chatLocation !== 'undecided') {
      unsubscribe()
    } else if (next.activePendingCreationId !== id || next.activeView !== 'terminal') {
      unsubscribe()
      next.removePendingWorktreeCreation(id)
    }
  })
  return true
}
