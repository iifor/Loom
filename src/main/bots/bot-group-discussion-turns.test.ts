import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { noteBotGroupMemberReply } from './bot-group-latest'
import { runtimeBotGroups } from './bot-group-runtime'
import { journalSubmission } from './bot-journal-submission.test-fixture'

const journal = vi.hoisted(() => vi.fn())
vi.mock('./bot-structured-host', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  requireStructuredHost: async () => ({
    journalReads: () => ({ operationWindow: journal, operationSent: async () => true })
  })
}))

const BOTS = ['a', 'b', 'c'].map((key) => ({
  id: `bot-${key}`,
  name: key.toUpperCase(),
  avatar: null,
  agent: 'claude' as const,
  sessionId: `bot-group-member-${key}`
}))

/** A finished turn that the send `id` opened and that ended with one reply. */
function finishedTurn(id: string) {
  const items: AgentJournalRenderItem[] = [
    { kind: 'turn' as const, state: 'completed' as const, turnId: id, userItemId: `${id}-prompt` },
    { kind: 'message' as const, role: 'user' as const, blocks: [] },
    {
      kind: 'message' as const,
      role: 'assistant' as const,
      blocks: [{ type: 'text' as const, text: `Reply to ${id}` }]
    }
  ].map((body, sequence) => ({
    itemId: sequence === 0 ? id : sequence === 1 ? `${id}-prompt` : `${id}-reply`,
    revision: 1,
    sequence,
    observedAt: 20,
    turnScope: { kind: 'turn', turnItemId: id },
    body: sequence === 0 ? { ...body, completedAt: 20, outcome: 'success' } : body
  }))
  return {
    items,
    submissions: [journalSubmission({ clientMessageId: id, providerItemId: `${id}-prompt` })]
  }
}

it('keeps one speaker at a time in a discussion, in member order, until it pauses or a newer post takes over', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'loom-room-discussion-'))
  const db = new OrchestrationDb(join(directory, 'orchestration.db'))
  const runtime = {
    getOrchestrationDb: () => db,
    bots: { assertEnabled: () => {}, enabled: () => true, list: () => BOTS },
    notifyBotGroupsChanged: () => {}
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: settlement and hand-offs only use these runtime ports.
  const groups = runtimeBotGroups(runtime as unknown as LoomRuntimeService)
  const { store } = groups
  onTestFinished(async () => {
    await vi.waitFor(() => expect(groups.deliveries.size).toBe(0))
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  journal.mockImplementation(async (anchors: { turnIds?: string[] }) => ({
    snapshot: anchors.turnIds ? finishedTurn(anchors.turnIds[0]) : { items: [], submissions: [] }
  }))
  store.put({
    id: 'room-1',
    name: 'Ideas',
    hostId: 'local',
    revision: 1,
    folder: '/work/ideas',
    folderWorkspaceId: 'folder:ideas',
    createdAt: 0,
    members: BOTS.map(({ id, sessionId }) => ({ botId: id, sessionId })),
    replyMode: { kind: 'discussion', pauseAfterRounds: 2 }
  })
  const post = (id: string, speaker: (typeof BOTS)[number]) => {
    const { id: botId, name: botName, ...turn } = speaker
    return store.append({
      id,
      groupId: 'room-1',
      author: { kind: 'owner' },
      text: 'An idea',
      createdAt: 0,
      turns: [{ ...turn, botId, botName, operationId: id }]
    })
  }
  const speaking = () => store.messages('room-1', 1)[0].turns[0]

  post('idea', BOTS[0])
  const speakers: string[] = []
  for (let turn = speaking(), speech = 1; speech < 6; speech++, turn = speaking()) {
    await noteBotGroupMemberReply(groups.runtime, turn.sessionId, turn.operationId)
    speakers.push(speaking().botId)
  }
  expect(speakers).toEqual(['bot-b', 'bot-c', 'bot-a', 'bot-b', 'bot-c'])
  expect(store.messages('room-1', 1)[0]).toMatchObject({ discussionTurn: 6, rootRequestId: 'idea' })

  // Two rounds of three members are six speeches: the sixth ends in a pause, not a seventh.
  const sixth = speaking()
  await noteBotGroupMemberReply(groups.runtime, sixth.sessionId, sixth.operationId)
  expect(store.messages('room-1', 1)[0]).toMatchObject({ pausedAfter: 2, turns: [] })

  post('second', BOTS[1])
  const opener = speaking()
  await noteBotGroupMemberReply(groups.runtime, opener.sessionId, opener.operationId)
  const stale = speaking()
  expect(stale.botId).toBe('bot-c')
  post('third', BOTS[0])
  const lines = store.messages('room-1', 40).length
  await noteBotGroupMemberReply(groups.runtime, stale.sessionId, stale.operationId)
  expect(store.messages('room-1', 40)).toHaveLength(lines)
})
