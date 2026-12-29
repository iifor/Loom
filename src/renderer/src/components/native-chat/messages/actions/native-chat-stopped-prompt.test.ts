import { describe, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { findUnansweredStoppedUserPrompt } from './native-chat-stopped-prompt'

function item(
  itemId: string,
  sequence: number,
  body: AgentJournalRenderItem['body']
): AgentJournalRenderItem {
  return {
    itemId,
    sequence,
    observedAt: 1_000 + sequence,
    revision: 1,
    body
  }
}

describe('findUnansweredStoppedUserPrompt', () => {
  it('returns the prompt when the latest turn was cancelled before any AI output', () => {
    const prompt = item('u-1', 1, {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'check this' }]
    })
    const items: AgentJournalRenderItem[] = [
      prompt,
      item('r-1', 2, {
        kind: 'message',
        role: 'reasoning',
        blocks: [{ type: 'text', text: 'thinking...' }]
      }),
      item('t-1', 3, {
        kind: 'turn',
        turnId: 'turn-1',
        state: 'interrupted',
        outcome: 'cancellation',
        startedAt: 1_000,
        completedAt: 2_000
      })
    ]
    expect(findUnansweredStoppedUserPrompt(items, [])?.itemId).toBe('u-1')
  })

  it('returns null when the AI already emitted visible text or tool calls before stop', () => {
    const prompt = item('u-1', 1, {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'check this' }]
    })
    const withReply: AgentJournalRenderItem[] = [
      prompt,
      item('a-1', 2, {
        kind: 'message',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'Here is what I found' }]
      }),
      item('t-1', 3, {
        kind: 'turn',
        turnId: 'turn-1',
        state: 'interrupted',
        outcome: 'cancellation',
        startedAt: 1_000,
        completedAt: 2_000
      })
    ]
    const withTool: AgentJournalRenderItem[] = [
      prompt,
      item('tc-1', 2, {
        kind: 'tool-call',
        name: 'Read',
        input: { path: 'a.ts' },
        state: 'failed',
        endedAs: 'interrupted'
      }),
      item('t-1', 3, {
        kind: 'turn',
        turnId: 'turn-1',
        state: 'interrupted',
        outcome: 'cancellation',
        startedAt: 1_000,
        completedAt: 2_000
      })
    ]
    expect(findUnansweredStoppedUserPrompt(withReply, [])).toBeNull()
    expect(findUnansweredStoppedUserPrompt(withTool, [])).toBeNull()
  })

  it('returns null when the latest turn succeeded or had a slash command', () => {
    const completed: AgentJournalRenderItem[] = [
      item('u-1', 1, {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: 'hello' }]
      }),
      item('t-1', 2, {
        kind: 'turn',
        turnId: 'turn-1',
        state: 'completed',
        outcome: 'success',
        startedAt: 1_000,
        completedAt: 2_000
      })
    ]
    const command: AgentJournalRenderItem[] = [
      item('u-2', 1, {
        kind: 'message',
        role: 'user',
        command: { name: 'compact', instructions: '' },
        blocks: [{ type: 'text', text: '/compact' }]
      }),
      item('t-2', 2, {
        kind: 'turn',
        turnId: 'turn-1',
        state: 'interrupted',
        outcome: 'cancellation',
        startedAt: 1_000,
        completedAt: 2_000
      })
    ]
    expect(findUnansweredStoppedUserPrompt(completed, [])).toBeNull()
    expect(findUnansweredStoppedUserPrompt(command, [])).toBeNull()
  })
})
