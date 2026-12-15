import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useAgentDetectionTargetForWorktree } from '@/lib/agent-session/launch/inventory/useAgentDetectionTarget'
import { useDetectedAgents } from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import { readCollaborationFlows, type CollaborationFlowChoice } from './collaboration-flows'

const NO_AGENTS: readonly string[] = []

/** The saved collaboration flows and the agents enabled for this workspace's host. */
export function useCollaborationFlows(
  worktreeId: string | null
): CollaborationFlowChoice & { available: readonly string[] } {
  const stored = useAppStore((s) => s.settings?.collaborationFlows)
  const detection = useAgentDetectionTargetForWorktree(worktreeId)
  const { detectedIds } = useDetectedAgents(detection, 'enabled')
  const choice = useMemo(() => readCollaborationFlows(stored), [stored])
  const available = detectedIds ?? NO_AGENTS
  return useMemo(() => ({ ...choice, available }), [choice, available])
}
