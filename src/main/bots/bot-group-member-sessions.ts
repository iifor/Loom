import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import { newBotGroupMemberSessionId, type BotGroupMember } from '../../shared/bots/bot-group'
import { startBotSession } from './bot-chat-session'
import type { BotGroupRuntime } from './bot-group-runtime'
import { closeMemberChat } from './bot-mail-chat'

/** One background native session per bot; if any fails to start, the others close. */
export async function startMembers(
  groups: BotGroupRuntime,
  bots: readonly Bot[],
  readOnly = false
): Promise<BotGroupMember[]> {
  const started = await Promise.allSettled(
    bots.map(async (bot) => ({
      botId: bot.id,
      sessionId: await startBotSession(
        groups.runtime,
        readOnly ? { ...bot, permissionMode: 'ask' } : bot,
        {
          sessionId: newBotGroupMemberSessionId(randomUUID(), readOnly),
          background: true
        }
      )
    }))
  )
  const members = started.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  const failed = started.find((result) => result.status === 'rejected')
  if (failed) {
    await closeSessions(groups, members)
    throw failed.reason
  }
  return members
}

export const closeSessions = async (
  groups: BotGroupRuntime,
  sessions: readonly BotGroupMember[]
) => {
  // Settled, so one session that will not close never leaves the others open.
  await Promise.allSettled(sessions.map((member) => closeMemberChat(groups.runtime, member)))
}
