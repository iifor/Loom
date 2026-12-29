import type { AgentSessionLatestTurn } from '../../../../../../shared/agent-session/agent-session-wire'
import { isRootAgentJournalItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-producer'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalCardSubmission } from '../../../../../../shared/agent-session/requests/agent-session-queued-submission'
import { latestNativeChatTurnSinceRequest } from '../../../../../../shared/native-chat/transcript/continuation/native-chat-loom-stop-cut'

export type UnansweredStoppedPrompt = Omit<AgentJournalRenderItem, 'body'> & {
  body: AgentJournalMessageItem
}

function hasVisibleAssistantOutput(item: AgentJournalRenderItem): boolean {
  const { body } = item
  if (body.kind === 'turn' || body.kind === 'status') {
    return false
  }
  if (body.kind === 'message') {
    if (body.role === 'reasoning' || body.role === 'system') {
      return false
    }
    if (body.role === 'assistant') {
      return body.blocks.some(
        (block) =>
          (block.type === 'text' && block.text.trim().length > 0) || block.type === 'image-ref'
      )
    }
    return false
  }
  // Tool calls, diffs, approvals, questions, subagents and handoffs all mean the agent already acted.
  return true
}

/**
 * Returns the latest root user prompt when the newest turn ended as interrupted before the agent
 * produced any visible reply or tool activity; otherwise null.
 */
export function findUnansweredStoppedUserPrompt(
  journalItems: readonly AgentJournalRenderItem[],
  submissions: readonly AgentJournalCardSubmission[],
  latestTurn?: AgentSessionLatestTurn | null
): UnansweredStoppedPrompt | null {
  const latest = latestNativeChatTurnSinceRequest(journalItems, submissions, undefined, undefined, {
    latestTurn
  })
  if (!latest || (latest.verdict !== 'cancellation' && latest.verdict !== 'superseded')) {
    return null
  }
  for (let index = journalItems.length - 1; index >= 0; index -= 1) {
    const item = journalItems[index]!
    if (!isRootAgentJournalItem(item)) {
      continue
    }
    if (hasVisibleAssistantOutput(item)) {
      return null
    }
    if (
      item.body.kind === 'message' &&
      item.body.role === 'user' &&
      !item.body.from &&
      !item.body.command
    ) {
      return { ...item, body: item.body }
    }
  }
  return null
}
