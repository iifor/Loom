import { useCallback, useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import type { NativeChatHarnessSwitchControl } from '@/components/native-chat/session/options/structured/use-native-chat-harness-switch'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import { isNativeChatAgent } from '../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'

/** Lets a pending new chat switch agent/provider before the session launches. */
export function usePendingNativeChatHarnessSwitch(args: {
  creationId: string
  agent: TuiAgent | null | undefined
  executionHostId: string | undefined
  worktreeId: string | undefined
  handedOff: boolean
}): NativeChatHarnessSwitchControl | null {
  const { creationId, agent, executionHostId, worktreeId, handedOff } = args
  // Only pass worktreeId when its host resolves in store; otherwise let the switcher fall back to target.
  const resolvedWorktreeId = useAppStore((s) =>
    worktreeId && getResolvedExecutionHostIdForWorktree(s, worktreeId) !== null
      ? worktreeId
      : undefined
  )
  const target = useMemo(
    () => structuredAgentSessionTargetForHost(executionHostId) ?? undefined,
    [executionHostId]
  )
  const switchTo = useCallback(
    async (
      nextAgent: string,
      pickedOptions?: Readonly<Record<string, string>>
    ): Promise<boolean> => {
      const store = useAppStore.getState()
      const current = store.pendingWorktreeCreations[creationId]
      if (!current || current.chatInputHandedOff) {
        return false
      }
      if (!isTuiAgent(nextAgent) || !isNativeChatAgent(nextAgent)) {
        return false
      }
      if (nextAgent === current.request.agent) {
        return true
      }
      const {
        sessionOptions: _oldSession,
        chatSessionOptions: _oldChat,
        ...otherLaunchInputs
      } = current.request.launchInputs ?? {}
      const nextLaunchInputs =
        Object.keys(otherLaunchInputs).length > 0 ? otherLaunchInputs : undefined
      const nextChatOptions =
        pickedOptions && Object.keys(pickedOptions).length > 0 ? { ...pickedOptions } : undefined
      store.updatePendingWorktreeCreation(creationId, {
        request: {
          ...current.request,
          agent: nextAgent,
          launchInputs: nextLaunchInputs
        },
        ...(nextChatOptions ? { chatSessionOptions: nextChatOptions } : {})
      })
      return true
    },
    [creationId]
  )

  return useMemo(() => {
    if (!agent || handedOff) {
      return null
    }
    return {
      activeAgent: agent,
      pendingSwitch: null,
      selectedAgent: agent,
      switching: false,
      ...(resolvedWorktreeId ? { worktreeId: resolvedWorktreeId } : {}),
      ...(target ? { target } : {}),
      switchTo
    }
  }, [agent, handedOff, resolvedWorktreeId, switchTo, target])
}
