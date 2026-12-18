import {
  isReadOnlyBotGroupMemberSession,
  type BotGroup,
  type BotGroupMember
} from '../../shared/bots/bot-group'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { closeSessions, startMembers } from './bot-group-member-sessions'
import { retireMembers } from './bot-group-membership'
import type { BotGroupRuntime } from './bot-group-runtime'

/** A session keeps the agent it started on, so a member whose bot changed agent restarts on a fresh one.
 *  Runs inside the group's queue; returns the saved group when any member moved. */
export async function restartMembersOnChangedAgent(
  groups: BotGroupRuntime,
  groupId: string
): Promise<BotGroup | null> {
  await groups.runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
  const records = readAgentSessionRecordStore()
  if (!records) {
    return null
  }
  const previous = groups.store.get(groupId)
  const bots = groups.runtime.bots.list()
  const started: BotGroupMember[] = []
  const restarted = async (members: readonly BotGroupMember[]): Promise<BotGroupMember[]> => {
    const next: BotGroupMember[] = []
    for (const member of members) {
      const bot = bots.find((entry) => entry.id === member.botId && entry.hostId === 'local')
      const provider = records.getRecord(member.sessionId)?.provider
      if (!bot || !provider || provider === bot.agent) {
        next.push(member)
        continue
      }
      const [fresh] = await startMembers(
        groups,
        [bot],
        isReadOnlyBotGroupMemberSession(member.sessionId)
      )
      started.push(fresh)
      next.push(fresh)
    }
    return next
  }
  try {
    const members = await restarted(previous.members)
    const threads: NonNullable<BotGroup['threads']> = []
    for (const thread of previous.threads ?? []) {
      threads.push({ ...thread, members: await restarted(thread.members) })
    }
    if (started.length === 0) {
      return null
    }
    return await retireMembers(groups, {
      ...previous,
      members,
      ...(previous.threads && { threads })
    })
  } catch (error) {
    await closeSessions(groups, started)
    throw error
  }
}

/** After a bot's agent changes: every room it sits in moves it to a session of the new agent. */
export async function restartBotGroupMembersOnChangedAgent(
  groups: BotGroupRuntime,
  botId: string
): Promise<void> {
  for (const { id, members, threads } of groups.store.list()) {
    const rooms = [members, ...(threads ?? []).map((thread) => thread.members)]
    if (rooms.some((room) => room.some((member) => member.botId === botId))) {
      await runKeyedSerializedOperation(groups.queues, id, () =>
        restartMembersOnChangedAgent(groups, id).then((group) => group && groups.named(group))
      )
    }
  }
}
