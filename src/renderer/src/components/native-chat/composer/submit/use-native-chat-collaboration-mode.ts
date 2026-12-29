import { useCallback, useContext, useMemo, type RefObject } from 'react'
import { collaborationCoordinatorPrompt } from '@/lib/orchestration/collaboration-prompt'
import { useCollaborationFlows } from '@/lib/orchestration/use-collaboration-flows'
import {
  markCollaborationSessionPending,
  rememberCollaborationSessionFlow
} from '@/lib/orchestration/collaboration-session-flow'
import type { NativeChatPickerItem } from '../../../../../../shared/native-chat/input/composer/native-chat-picker-items'
import { structuredAgentSessionModePickDraft } from '../../../../../../shared/agent-session/view/structured-agent-session-goal-mode'
import { STRUCTURED_AGENT_SESSION_COLLABORATE_COMMAND } from '../../../../../../shared/agent-session/view/structured-agent-session-slash-menu'
import {
  NativeChatViewTabContext,
  useNativeChatViewState
} from '../../pane/ownership/native-chat-view-memory'
import {
  writeNativeChatComposerText,
  type NativeChatComposerInput
} from '../editor/native-chat-composer-input'
import {
  useNativeChatStructuredComposerSend,
  type NativeChatStructuredComposerSend,
  type UseNativeChatStructuredComposerSendArgs
} from './use-native-chat-structured-composer-send'

/** What the composer's mode chip shows for multi-agent collaboration. */
export type NativeChatCollaborationChip = {
  active: boolean
  setActive: (next: boolean) => void
  flowId: string | null
  flowName: string | null
  flows: readonly { id: string; name: string }[]
  selectFlow: (flowId: string | null) => void
  exit: () => void
}

export type NativeChatCollaborationMode = {
  chip: NativeChatCollaborationChip | undefined
  via: <TItem extends NativeChatPickerItem>(pick: (item: TItem) => void) => (item: TItem) => void
  send: NativeChatStructuredComposerSend
}

/** `/collaborate` turns the next message into a request this chat coordinates, with its Run view beside it. */
export function useNativeChatCollaborationMode({
  textareaRef,
  ...sendArgs
}: UseNativeChatStructuredComposerSendArgs & {
  textareaRef: RefObject<NativeChatComposerInput | null>
}): NativeChatCollaborationMode {
  const sendStructured = useNativeChatStructuredComposerSend(sendArgs)
  const { draftScopeKey, setCaret, setDraft, structuredTransport } = sendArgs
  const view = useContext(NativeChatViewTabContext)
  // Like goal entry, the mode belongs to the draft and survives the view being released.
  const [entered, setEntered] = useNativeChatViewState(`collaborate-entry:${draftScopeKey}`, false)
  const active = entered && structuredTransport !== undefined
  const [flowId, setFlowId] = useNativeChatViewState<string | null>(
    `collaborate-flow:${draftScopeKey}`,
    null
  )
  const choice = useCollaborationFlows(view?.worktreeId ?? null)
  const flow = flowId ? (choice.flows.find((candidate) => candidate.id === flowId) ?? null) : null

  const interceptPick = useCallback(
    <TItem extends NativeChatPickerItem>(pick: (item: TItem) => void) =>
      (item: TItem) => {
        const isCollaborate =
          item.kind === 'command' &&
          item.loomOwned === true &&
          item.name === STRUCTURED_AGENT_SESSION_COLLABORATE_COMMAND.name
        if (!isCollaborate || !structuredTransport) {
          pick(item)
          return
        }
        const input = textareaRef.current
        const next = structuredAgentSessionModePickDraft(
          input?.value ?? '',
          input?.selectionStart ?? 0,
          item
        )
        if (!next) {
          return
        }
        setDraft(next.draft)
        if (input) {
          writeNativeChatComposerText(input, next.draft, next.caret)
        }
        setCaret(next.caret)
        setEntered(true)
      },
    [setCaret, setDraft, setEntered, structuredTransport, textareaRef]
  )

  const send = useCallback<NativeChatStructuredComposerSend>(
    async (text, attachments, intent) => {
      if (!active || !structuredTransport) {
        return sendStructured(text, attachments, intent)
      }
      const prompt = collaborationCoordinatorPrompt(
        {
          flow,
          available: choice.available,
          instructions: choice.coordinatorInstructions,
          capabilityRouting: choice.capabilityRouting,
          customCapabilities: choice.customCapabilities
        },
        text
      )
      const sessionId = structuredTransport.sessionId
      const accepted = await sendStructured(prompt, attachments, intent)
      if (accepted) {
        setEntered(false)
        if (sessionId) {
          markCollaborationSessionPending(sessionId)
          if (flow) {
            rememberCollaborationSessionFlow(sessionId, flow)
          }
        }
      }
      return accepted
    },
    [active, choice, flow, sendStructured, setEntered, structuredTransport]
  )

  const chip = useMemo<NativeChatCollaborationChip | undefined>(
    () =>
      structuredTransport !== undefined
        ? {
            active,
            setActive: setEntered,
            flowId: flow?.id ?? null,
            flowName: flow?.name ?? null,
            flows: choice.flows.map(({ id, name }) => ({ id, name })),
            selectFlow: setFlowId,
            exit: () => setEntered(false)
          }
        : undefined,
    [active, choice.flows, flow, setEntered, setFlowId, structuredTransport]
  )
  return useMemo(() => ({ chip, via: interceptPick, send }), [chip, interceptPick, send])
}
