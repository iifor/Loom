import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from 'react'
import { useAppStore } from '@/store/index'
import { structuredChatTabById } from '@/lib/agent-session/tab-identity/structured-chat-tab-index'
import { useStructuredChatTabNaming } from '@/runtime/native-chat/naming/structured-conversation-name'
import { structuredChatDisplayName } from '../../../../../shared/agent-session/view/structured-chat-row-name'
import { AgentSessionContinuationDialog } from '@/components/agent-session-continuation/AgentSessionContinuationDialog'
import { buildAgentSessionContinuationPrompt } from '../../../../../shared/agent-session/conversation-context/agent-session-continuation'
import type { AgentSessionContinuationRequest } from '../../../../../shared/agent-session/conversation-context/agent-session-continuation'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import { executionHostIdForStructuredTarget } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { NativeChatOrcaStopContext } from '@/components/native-chat/messages/notices/native-chat-orca-stop-context'
import type { NativeChatOrcaStopView } from '@/components/native-chat/messages/notices/native-chat-orca-stop-context'
import { resolveNativeChatSessionContext } from '@/components/native-chat/pane/routing/native-chat-session-context'
import type { NativeChatMessage } from '../../../../../shared/native-chat/native-chat-types'
import type { NativeChatStructuredViewProps } from '@/components/native-chat/native-chat-view-types'
import type { NativeChatFileLinkContext } from '@/components/native-chat/links/actions/native-chat-file-link-context'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { NativeChatDock } from '@/components/native-chat/pane/dock/NativeChatDock'
import { NativeChatUsageLimitDock } from './NativeChatUsageLimitDock'
import { useStructuredUsageLimitDockBinding } from './native-chat-usage-limit-dock-focus'
import {
  UsageLimitActionsContext,
  useNativeChatUsageLimitActions,
  type UsageLimitActions
} from './native-chat-usage-limit-actions-context'

export { UsageLimitActionsContext, useNativeChatUsageLimitActions, type UsageLimitActions }

export function NativeChatUsageLimitActionsProvider({
  pane,
  directory,
  view,
  recovery,
  dock,
  children
}: {
  pane: Omit<NativeChatStructuredViewProps, 'mode'>
  directory: NativeChatFileLinkContext | null
  view: NativeChatOrcaStopView
  recovery: {
    readCurrent: boolean
    canSwitchAccount: boolean | undefined
    canSwitchAntigravityAccount?: boolean | undefined
    epoch?: string | null
    messages: readonly NativeChatMessage[]
  }
  dock: {
    shown: boolean
    composerShown: boolean
    answerablePrompt: boolean
    rootRef: RefObject<HTMLDivElement | null>
    questionAnswerInputRef: RefObject<HTMLTextAreaElement | null>
    focusComposer: () => void
  }
  children: ReactNode
}): React.JSX.Element {
  const { messages } = recovery
  const { joinTo, scopeKey, focusController } = useStructuredUsageLimitDockBinding(
    pane,
    recovery.epoch,
    dock.composerShown,
    dock.answerablePrompt,
    dock.rootRef,
    dock.questionAnswerInputRef,
    dock.focusComposer
  )
  const loading = !recovery.readCurrent
  const active = view.usageLimitTurnItemId !== null
  const hasUsageLimitStop = active || view.usageLimitCut != null
  const hostId = executionHostIdForStructuredTarget(pane.target)
  const intentKey = JSON.stringify([
    hostId,
    pane.sessionId,
    pane.agent,
    recovery.epoch,
    view.usageLimitTurnItemId,
    recovery.readCurrent,
    pane.isVisible
  ])
  const intent = useRef<{ key: string; pending: boolean } | null>(null)
  const [preparing, setPreparing] = useState<string | null>(null)
  useLayoutEffect(() => {
    const current = { key: intentKey, pending: false }
    intent.current = current
    setPreparing(null)
    return () => {
      if (intent.current === current) {
        intent.current = null
      }
    }
  }, [intentKey])
  const handOffPreparing = preparing === intentKey
  const disabled = loading || handOffPreparing
  const chatTab = useAppStore((state) =>
    directory
      ? structuredChatTabById(state.unifiedTabsByWorktree, directory.worktreeId, pane.tabId)
      : undefined
  )
  const chatNaming = useStructuredChatTabNaming(chatTab)
  const [prepared, setPrepared] = useState<{
    key: string
    request: AgentSessionContinuationRequest
    onStarted?: () => void
  } | null>(null)
  const request = prepared?.key === intentKey ? prepared.request : null
  const canHandOff =
    hasUsageLimitStop &&
    pane.isVisible &&
    recovery.epoch &&
    directory &&
    isTuiAgent(pane.agent) &&
    directory.runtimeEnvironmentId ===
      (pane.target.kind === 'environment' ? pane.target.environmentId : null)
  const openHandOff = useCallback(async (): Promise<void> => {
    if (!active || !canHandOff || !directory || !recovery.epoch || !isTuiAgent(pane.agent)) {
      return
    }
    const current = intent.current
    if (!current || current.pending) {
      return
    }
    current.pending = true
    setPreparing(current.key)
    const onStarted = view.onUsageLimitHandOffStarted
    const context = await resolveNativeChatSessionContext({
      target: pane.target,
      sessionId: pane.sessionId,
      worktreeId: directory.worktreeId,
      epoch: recovery.epoch,
      messages
    })
    if (intent.current !== current) {
      return
    }
    setPreparing(null)
    if (!context) {
      current.pending = false
      return
    }
    const source = {
      sourceKind: 'chat' as const,
      sourceAgent: pane.agent,
      sourceTitle:
        structuredChatDisplayName(
          chatTab?.customLabel,
          chatNaming.name,
          chatTab?.label ?? '',
          chatNaming.userNamed ? 'user' : undefined
        ) || undefined,
      // The folder the chat runs in, which its transcript's relative paths name.
      sourceWorkingDirectory: directory.pathBase ?? directory.worktreePath,
      ...context
    }
    if (buildAgentSessionContinuationPrompt(source, 'focused')) {
      setPrepared({
        key: current.key,
        onStarted,
        request: {
          source,
          worktreeId: directory.worktreeId,
          workspacePath: directory.worktreePath,
          initialCwd: directory.worktreePath,
          groupId: pane.groupId,
          launchSource: 'native_chat',
          avoidSourceAgent: true,
          replacedSessionId: pane.sessionId
        }
      })
    } else {
      current.pending = false
    }
  }, [
    active,
    canHandOff,
    directory,
    pane.agent,
    pane.groupId,
    pane.sessionId,
    pane.target,
    recovery.epoch,
    chatTab,
    chatNaming,
    messages,
    view.onUsageLimitHandOffStarted
  ])
  const actions = useMemo<UsageLimitActions>(
    () => ({
      account: null,
      disabled,
      preparing: handOffPreparing,
      ...(canHandOff || (loading && isTuiAgent(pane.agent))
        ? {
            handOff: () => {
              void openHandOff()
            }
          }
        : {})
    }),
    [canHandOff, disabled, handOffPreparing, loading, openHandOff, pane.agent]
  )
  const stopView = useMemo(
    () => ({
      ...view,
      continueUsageLimit: (hadFocus?: boolean) => {
        intent.current = { key: intentKey, pending: false }
        setPreparing(null)
        setPrepared(null)
        view.continueUsageLimit(hadFocus)
      }
    }),
    [intentKey, view]
  )
  return (
    <UsageLimitActionsContext.Provider value={actions}>
      <NativeChatOrcaStopContext.Provider value={stopView}>
        <NativeChatDock
          shown={dock.shown}
          active={pane.isVisible}
          keepFloatingTerminalTriggerClear={pane.isVisible}
        >
          <NativeChatUsageLimitDock
            messages={messages}
            agentName={structuredAgentLabel(pane.agent)}
            joinTo={joinTo}
            scopeKey={scopeKey}
            focusController={focusController}
          >
            {children}
          </NativeChatUsageLimitDock>
        </NativeChatDock>
      </NativeChatOrcaStopContext.Provider>
      {request ? (
        <AgentSessionContinuationDialog
          open
          request={request}
          onStarted={prepared?.onStarted}
          onOpenChange={(open) => {
            if (!open) {
              intent.current = { key: intentKey, pending: false }
              setPrepared(null)
            }
          }}
        />
      ) : null}
    </UsageLimitActionsContext.Provider>
  )
}
