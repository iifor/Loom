import type { BotGroupMessage } from './bot-group-schema'

/** What a bot's room line says: who asked or told whom, whose discussion turn follows whose, whose
 *  reply the asker read, or a plain follow-up. */
export type BotGroupPeerLine =
  | { kind: 'asked' | 'told' | 'turn'; from: string; to: string }
  | { kind: 'read'; reader: string; peer: string }
  | { kind: 'followed'; bot: string }
  | { kind: 'items'; bot: string }
  | { kind: 'paused' | 'discussionPaused'; count: number }
  | { kind: 'discussionEnded'; bot: string }
  | { kind: 'moderatorRound' | 'moderatorClose'; bot: string }

/** A row with no stored requester or replier (older ones too) is a plain follow-up: the room's
 *  loaded history cannot say which peer, if any, it answered. */
export function botGroupPeerLine(message: BotGroupMessage): BotGroupPeerLine {
  if (message.pausedAfter && message.discussionEnded) {
    return {
      kind: 'discussionEnded',
      bot: message.author.kind === 'bot' ? message.author.name : ''
    }
  }
  if (message.pausedAfter) {
    return {
      kind: message.discussionTurn ? 'discussionPaused' : 'paused',
      count: message.pausedAfter
    }
  }
  const name =
    (message.author.kind === 'bot' ? message.author.name : null) ?? message.turns[0]?.botName ?? ''
  if (message.discussionModeration === 'round' || message.discussionModeration === 'close') {
    return {
      kind: message.discussionModeration === 'round' ? 'moderatorRound' : 'moderatorClose',
      bot: message.turns[0]?.botName ?? name
    }
  }
  if (message.requester) {
    const kind = message.discussionTurn ? 'turn' : message.requester.told ? 'told' : 'asked'
    return { kind, from: message.requester.name, to: message.turns[0]?.botName ?? name }
  }
  if (message.fromItems) {
    return { kind: 'items', bot: name }
  }
  return message.answeredBy
    ? { kind: 'read', reader: name, peer: message.answeredBy.name }
    : { kind: 'followed', bot: name }
}
