import type { BotGroupReplyMode } from './bot-group-record-schema'
import type { BotGroupMessage } from './bot-group-schema'

export {
  BOT_GROUP_DISCUSSION_BACKGROUND_MAX,
  BOT_GROUP_DISCUSSION_PROMPT_MAX,
  BOT_GROUP_DISCUSSION_ROLE_MAX,
  BOT_GROUP_DISCUSSION_ROUNDS_MAX
} from './bot-group-record-schema'

/** Rounds a discussion runs before it pauses, until its owner picks a count. */
export const BOT_GROUP_DISCUSSION_ROUNDS = 5

/** What each speaker is told in a discussion room until its owner writes their own format. */
export const BOT_GROUP_DISCUSSION_PROMPT = `Each time you speak:
1. State the idea as you now understand it, or your own version of it, in two or three sentences.
2. Think critically: name the holes and problems in the current idea, including in what earlier speakers said.
3. Sum up what is worth keeping and what should be dropped.
Beyond that, say what you think matters.
Step outside the frame the idea came in: question its premises, look from a higher level of abstraction, borrow from other fields. Do not repeat what was already said or agree to be polite; every turn must move the idea forward. Speak in the language the owner posted the idea in. Discuss only: do not change files or start work unless the owner asks.`

/** The speaking format of a discussion room; undefined for every other reply mode. */
export function botGroupDiscussionPrompt(mode: BotGroupReplyMode): string | undefined {
  return mode.kind === 'discussion' ? (mode.prompt ?? BOT_GROUP_DISCUSSION_PROMPT) : undefined
}

/** Rounds before a discussion pauses for its owner; 0 never pauses. */
export function botGroupDiscussionRounds(mode: BotGroupReplyMode): number {
  return mode.kind === 'discussion' ? (mode.pauseAfterRounds ?? BOT_GROUP_DISCUSSION_ROUNDS) : 0
}

/** How many speeches a request's discussion gets before it pauses for the owner: its rounds times
 *  the room's members. Infinity when the owner chose never to pause. */
export function botGroupDiscussionSpeechLimit(mode: BotGroupReplyMode, members: number): number {
  const rounds =
    mode.kind === 'discussion' ? (mode.pauseAfterRounds ?? BOT_GROUP_DISCUSSION_ROUNDS) : 0
  return rounds > 0 ? rounds * Math.max(1, members) : Number.POSITIVE_INFINITY
}

/** Who speaks after `lastSpeakerId`: the next of `order` that may speak, never the last speaker again. */
export function nextBotGroupDiscussionSpeaker(
  order: readonly string[],
  lastSpeakerId: string | undefined,
  maySpeak: (botId: string) => boolean
): string | undefined {
  const from = lastSpeakerId === undefined ? -1 : order.indexOf(lastSpeakerId)
  for (let step = 1; step <= order.length; step++) {
    const botId = order[(from + step) % order.length]
    if (botId !== lastSpeakerId && maySpeak(botId)) {
      return botId
    }
  }
  return undefined
}

export type BotGroupDiscussionModeration = 'open' | 'round' | 'close'

/** The last line of a moderator's message that ends the discussion. */
export const BOT_GROUP_DISCUSSION_END_LINE = 'END DISCUSSION'

const END_LINES = new Set(['end discussion', '讨论结束', '討論結束'])

/** Whether `reply` ends on the moderator's end line, Markdown emphasis and punctuation aside. */
export function endsBotGroupDiscussion(reply: string): boolean {
  const last = reply.trimEnd().split('\n').at(-1) ?? ''
  const plain = last
    .replace(/[*_`#>~]/g, '')
    .replace(/[.。!！:：\s]+$/u, '')
    .trim()
    .toLowerCase()
  return END_LINES.has(plain)
}

/** The room's moderator when it may run this discussion: a member, other than whom someone is left
 *  to speak. */
export function botGroupDiscussionModerator(
  mode: BotGroupReplyMode,
  order: readonly string[],
  maySpeak: (botId: string) => boolean
): string | undefined {
  const id = mode.kind === 'discussion' ? mode.moderatorBotId : undefined
  return id && order.includes(id) && maySpeak(id) && order.some((other) => other !== id)
    ? id
    : undefined
}

/** Where a moderated discussion's line stands: which moderation it is, if its speaker moderates,
 *  and member speeches through it, in the request and in the round. */
export type BotGroupModeratedLine = {
  botId: string
  moderation?: BotGroupDiscussionModeration
  spoken: number
  roundSpoken: number
}

export type BotGroupModeratedStep =
  | {
      kind: 'speak'
      botId: string
      moderation?: BotGroupDiscussionModeration
      spoken: number
      roundSpoken: number
    }
  | { kind: 'pause'; rounds: number; ended: boolean }
  | { kind: 'none' }

/** What follows `last` in a discussion `moderatorId` runs: the moderator opens, members speak in
 *  `order` until each who may has spoken once, the moderator sums up and picks who goes first,
 *  and at the round limit (0 never) or the moderator's end line it closes and the room pauses. */
export function nextBotGroupModeratedStep(input: {
  order: readonly string[]
  moderatorId: string
  last: BotGroupModeratedLine
  /** The member the moderator's reply named first, if any. */
  named?: string
  /** The moderator's reply ends on its end line. */
  ended: boolean
  rounds: number
  maySpeak: (botId: string) => boolean
}): BotGroupModeratedStep {
  const { moderatorId, last, rounds, maySpeak } = input
  const speakers = input.order.filter((id) => id !== moderatorId)
  const roundSize = Math.max(1, speakers.filter(maySpeak).length)
  const pausedRounds = Math.max(1, Math.ceil(last.spoken / Math.max(1, speakers.length)))
  if (last.botId === moderatorId && last.moderation) {
    if (last.moderation === 'close' || input.ended) {
      return { kind: 'pause', rounds: pausedRounds, ended: input.ended }
    }
    const first =
      (input.named && input.named !== moderatorId && maySpeak(input.named)
        ? input.named
        : undefined) ?? speakers.find(maySpeak)
    return first
      ? { kind: 'speak', botId: first, spoken: last.spoken + 1, roundSpoken: 1 }
      : { kind: 'none' }
  }
  if (rounds > 0 && last.spoken >= rounds * Math.max(1, speakers.length)) {
    return { kind: 'speak', botId: moderatorId, moderation: 'close', ...counts(last) }
  }
  if (last.roundSpoken >= roundSize) {
    return { kind: 'speak', botId: moderatorId, moderation: 'round', ...counts(last) }
  }
  const next = nextBotGroupDiscussionSpeaker(speakers, last.botId, maySpeak)
  return next
    ? { kind: 'speak', botId: next, spoken: last.spoken + 1, roundSpoken: last.roundSpoken + 1 }
    : { kind: 'speak', botId: moderatorId, moderation: 'round', ...counts(last) }
}

function counts(last: BotGroupModeratedLine): { spoken: number; roundSpoken: number } {
  return { spoken: last.spoken, roundSpoken: 0 }
}

/** `mode` for a room of `memberIds`: a default replier that left falls back to mentions only,
 *  and a discussion drops the moderator and roles of bots that left. */
export function fitBotGroupReplyMode(
  mode: BotGroupReplyMode,
  memberIds: readonly string[]
): BotGroupReplyMode {
  if (mode.kind === 'bot') {
    return memberIds.includes(mode.botId) ? mode : { kind: 'mentions' }
  }
  if (mode.kind !== 'discussion') {
    return mode
  }
  const { moderatorBotId, roles, ...rest } = mode
  const keptRoles = Object.entries(roles ?? {}).filter(
    ([botId]) => memberIds.includes(botId) && botId !== moderatorBotId
  )
  return {
    ...rest,
    ...(moderatorBotId && memberIds.includes(moderatorBotId) ? { moderatorBotId } : {}),
    ...(keptRoles.length > 0 ? { roles: Object.fromEntries(keptRoles) } : {})
  }
}

/** Where `message`, the line `botId` speaks on, stands in a discussion `moderatorId` runs. A
 *  person's post that wakes the moderator is its opening; lines saved before the room had a
 *  moderator count their speeches as members'. */
export function botGroupModeratedLine(
  message: Pick<
    BotGroupMessage,
    | 'rootRequestId'
    | 'discussionTurn'
    | 'discussionModeration'
    | 'discussionSpoken'
    | 'discussionRoundSpoken'
  >,
  botId: string,
  moderatorId: string
): BotGroupModeratedLine {
  const opening = message.rootRequestId === undefined && botId === moderatorId
  const moderation = message.discussionModeration ?? (opening ? 'open' : undefined)
  const spoken = message.discussionSpoken ?? (opening ? 0 : (message.discussionTurn ?? 1))
  return {
    botId,
    ...(moderation ? { moderation } : {}),
    spoken,
    roundSpoken: message.discussionRoundSpoken ?? (moderation ? 0 : spoken)
  }
}
