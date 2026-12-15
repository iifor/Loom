// A discussion room has one speaker at a time: who opens after the owner's post, and whether a
// finished turn may pass the turn on.
import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import {
  botGroupDiscussionModerator,
  botGroupDiscussionPrompt,
  botGroupModeratedLine,
  nextBotGroupDiscussionSpeaker
} from '../../shared/bots/bot-group-discussion'
import type { BotGroupDiscussionBrief } from './bot-group-turn-body'
import { botGroupAddressesMembers } from '../../shared/bots/bot-group-mentions'
import { startsBotGroupRequest } from '../../shared/bots/bot-group-schema'
import { botGroupTurnHasSavedEnd } from '../../shared/bots/bot-group-turn-end'
import type { BotGroupRuntime } from './bot-group-runtime'

/** A discussion room's post that names no one goes to one speaker: whoever follows the room's last. */
export function discussionOpeningAudience(
  groups: BotGroupRuntime,
  group: BotGroup,
  threadId: string | undefined,
  bots: readonly Bot[],
  prose: string,
  audience: string[]
): string[] {
  if (group.replyMode.kind !== 'discussion' || botGroupAddressesMembers(prose, group, bots)) {
    return audience
  }
  const last = groups.store
    .roomMessages(group.id, threadId, 40)
    .findLast((message) => message.turns.length > 0)
    ?.turns.at(-1)?.botId
  const maySpeak = (id: string) => bots.some((bot) => bot.id === id && !bot.paused)
  const order = group.members.map((member) => member.botId)
  // A moderated discussion opens with its moderator.
  const moderator = botGroupDiscussionModerator(group.replyMode, order, maySpeak)
  if (moderator) {
    return [moderator]
  }
  const next =
    nextBotGroupDiscussionSpeaker(
      group.members.map((member) => member.botId),
      last,
      maySpeak
    ) ?? audience.find(maySpeak)
  return next ? [next] : audience.slice(0, 1)
}

/** Whether the turn `operationId` of `message` may pass the turn on: it is on the request's own
 *  line or a discussion line, its line's other turns have ended, and no later line has taken over
 *  (a newer request, or this request's next speaker). */
export function holdsDiscussionFloor(
  groups: BotGroupRuntime,
  message: BotGroupMessage,
  operationId: string
): boolean {
  const rootRequestId = message.rootRequestId ?? message.id
  const line = groups.store.message(message.id)
  if (!line || (line.id !== rootRequestId && !line.discussionTurn)) {
    return false
  }
  const waiting = line.turns.some(
    (other) => other.operationId !== operationId && !other.error && !botGroupTurnHasSavedEnd(other)
  )
  return (
    !waiting &&
    !groups.store
      .roomMessages(line.groupId, line.threadId, 40)
      .some(
        (later) =>
          later.sequence > line.sequence &&
          (startsBotGroupRequest(later) ||
            (later.discussionTurn !== undefined && later.rootRequestId === rootRequestId))
      )
  )
}

/** What `turn`'s speaker is told on `message` in a discussion room; undefined in any other room. */
export function discussionBrief(
  groups: BotGroupRuntime,
  message: BotGroupMessage,
  turn: BotGroupTurn
): BotGroupDiscussionBrief | undefined {
  const room = groups.store.room(message.groupId, message.threadId)
  const mode = room.replyMode
  const format = botGroupDiscussionPrompt(mode)
  if (mode.kind !== 'discussion' || format === undefined) {
    return undefined
  }
  const bots = groups.runtime.bots.list()
  const moderatorId = botGroupDiscussionModerator(
    mode,
    room.members.map((member) => member.botId),
    (id) => bots.some((bot) => bot.id === id && !bot.paused)
  )
  const moderation = moderatorId
    ? botGroupModeratedLine(message, turn.botId, moderatorId).moderation
    : undefined
  const moderator = moderatorId && bots.find((bot) => bot.id === moderatorId)?.name
  const role = mode.roles?.[turn.botId]
  return {
    format,
    ...(mode.background ? { background: mode.background } : {}),
    ...(turn.botId === moderatorId
      ? moderation
        ? { moderation }
        : {}
      : {
          ...(role ? { role } : {}),
          ...(moderator ? { moderator } : {})
        })
  }
}
