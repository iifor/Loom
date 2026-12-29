import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import type { AgentSessionLatestTurn } from '../../../../../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalCardSubmission } from '../../../../../../shared/agent-session/requests/agent-session-queued-submission'
import { completeNativeChatStructuredUserAction } from '../../composer/submit/native-chat-structured-user-action'
import type { NativeChatStructuredComposerTransport } from '../../composer/submit/native-chat-structured-composer-transport'
import type { NativeChatComposerImageAttachment } from '../../attachments/chips/native-chat-image-attachment'
import { readNativeChatComposerDraft } from '../../drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '../../drafts/native-chat-draft-scope'
import {
  returnMessageToComposer,
  structuredAgentSessionMessageText
} from '../../session/structured/delivery/structured-agent-session-message-hand-back'
import { findUnansweredStoppedUserPrompt } from './native-chat-stopped-prompt'
import type { NativeChatResendSurface } from './native-chat-resend-context'

/**
 * Provides one-click Resend for delivered user prompts (sending immediately when idle or queueing
 * when a turn is running) and returns the stopped prompt to an empty composer when the user stops
 * a turn before the agent emits any reply or tool action.
 */
export function useNativeChatResend(input: {
  sessionId: string
  agent: AgentType
  journalItems: readonly AgentJournalRenderItem[]
  submissions: readonly AgentJournalCardSubmission[]
  latestTurn?: AgentSessionLatestTurn | null
  isWorking: boolean
  stopPressed: boolean
  queuedCount: number
  transport: NativeChatStructuredComposerTransport
  focusComposer: () => void
}): NativeChatResendSurface {
  const {
    sessionId,
    agent,
    journalItems,
    submissions,
    latestTurn,
    isWorking,
    stopPressed,
    queuedCount,
    transport,
    focusComposer
  } = input
  const latestRef = useRef({ journalItems, transport, agent, focusComposer })
  useLayoutEffect(() => {
    latestRef.current = { journalItems, transport, agent, focusComposer }
  }, [journalItems, transport, agent, focusComposer])

  // Armed only when this client pressed Stop, so viewing an already-interrupted chat never fills the composer.
  const armedStopRef = useRef(false)
  const returnedPromptIdRef = useRef<string | null>(null)
  useEffect(() => {
    armedStopRef.current = false
    returnedPromptIdRef.current = null
  }, [sessionId])

  useEffect(() => {
    if (stopPressed) {
      armedStopRef.current = true
    }
  }, [stopPressed])

  useEffect(() => {
    if (!armedStopRef.current || isWorking || stopPressed) {
      return
    }
    armedStopRef.current = false
    if (queuedCount > 0) {
      return
    }
    const prompt = findUnansweredStoppedUserPrompt(journalItems, submissions, latestTurn)
    if (!prompt || returnedPromptIdRef.current === prompt.itemId) {
      return
    }
    const scopeKey = structuredAgentSessionDraftScopeKey(sessionId)
    const draft = readNativeChatComposerDraft(scopeKey)
    if (draft.text.trim() !== '' || (draft.images?.length ?? 0) > 0) {
      return
    }
    const returned = returnMessageToComposer(
      scopeKey,
      `stopped-${prompt.itemId}`,
      prompt.body.blocks,
      undefined,
      undefined,
      prompt.body.skills
    )
    if (returned) {
      returnedPromptIdRef.current = prompt.itemId
      requestAnimationFrame(() => latestRef.current.focusComposer())
    }
  }, [isWorking, stopPressed, queuedCount, journalItems, submissions, latestTurn, sessionId])

  const resend = useCallback((messageId: string): void => {
    const {
      journalItems: items,
      transport: currentTransport,
      agent: currentAgent,
      focusComposer: focus
    } = latestRef.current
    if (currentTransport.sendBlockedReason || currentTransport.sendOut) {
      return
    }
    const item = items.find(
      (candidate) =>
        candidate.itemId === messageId &&
        candidate.body.kind === 'message' &&
        candidate.body.role === 'user' &&
        !candidate.body.from &&
        !candidate.body.command
    )
    if (!item || item.body.kind !== 'message') {
      return
    }
    const text = structuredAgentSessionMessageText(item.body)
    const attachments: NativeChatComposerImageAttachment[] = item.body.blocks.flatMap(
      (block, index) =>
        block.type === 'image-ref' && block.path
          ? [{ id: `resend-${messageId}-${index}`, path: block.path }]
          : []
    )
    if (!text.trim() && attachments.length === 0) {
      return
    }
    const targetSelection = currentTransport.harnessSwitch?.targetSelection
    const skills = item.body.skills
    const admission = currentTransport.send(text, attachments, {
      callerKeepsText: true,
      ...(targetSelection ? { targetSelection } : {}),
      ...(skills?.length ? { skills } : {})
    })
    if (admission !== false) {
      completeNativeChatStructuredUserAction(
        currentAgent,
        currentTransport,
        admission === true ? currentTransport.onSubmitted : undefined
      )
      focus()
    }
  }, [])

  const disabledReason = transport.sendBlockedReason ?? (transport.sendOut ? '' : undefined)

  return useMemo(
    () => ({
      resend,
      ...(disabledReason !== undefined ? { disabledReason } : {})
    }),
    [resend, disabledReason]
  )
}
