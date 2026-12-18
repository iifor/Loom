import { useCallback, useContext, useMemo, type RefObject } from 'react'
import { translate } from '@/i18n/i18n'
import { collaborationCoordinatorPrompt } from '@/lib/orchestration/collaboration-prompt'
import { openCollaborationBesideChat } from '@/lib/orchestration/orchestration-run-tab'
import { useCollaborationFlows } from '@/lib/orchestration/use-collaboration-flows'
import { rememberCollaborationSessionFlow } from '@/lib/orchestration/collaboration-session-flow'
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

/** What the composer's mode chip shows while `/collaborate` is on. */
export type NativeChatCollaborationChip = {
  flowName: string
  flows: readonly { id: string; name: string }[]
  selectFlow: (flowId: string) => void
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
  const flow = choice.flows.find((candidate) => candidate.id === flowId) ?? choice.defaultFlow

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
      if (flow.stages.length === 0) {
        structuredTransport.onError(
          translate(
            'orchestration.collab.emptyFlow',
            'This collaboration flow has no stages. Add one in Settings > Collaboration.'
          )
        )
        return false
      }
      const prompt = collaborationCoordinatorPrompt(
        { flow, available: choice.available, instructions: choice.coordinatorInstructions },
        text
      )
      const sessionId = structuredTransport.sessionId
      const accepted = await sendStructured(prompt, attachments, intent)
      if (accepted) {
        setEntered(false)
        if (view && sessionId) {
          rememberCollaborationSessionFlow(sessionId, flow)
          openCollaborationBesideChat(view.worktreeId, view.tabId, sessionId)
        }
      }
      return accepted
    },
    [active, choice, flow, sendStructured, setEntered, structuredTransport, view]
  )

  const chip = useMemo<NativeChatCollaborationChip | undefined>(
    () =>
      active
        ? {
            flowName: flow.name,
            flows: choice.flows.map(({ id, name }) => ({ id, name })),
            selectFlow: setFlowId,
            exit: () => setEntered(false)
          }
        : undefined,
    [active, choice.flows, flow.name, setEntered, setFlowId]
  )
  return useMemo(() => ({ chip, via: interceptPick, send }), [chip, interceptPick, send])
}
