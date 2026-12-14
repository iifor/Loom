import { OrchestrationError } from '../../orchestration-error'
import { BOT_ITEM_MAIL_SENDER } from '../../../../../shared/bots/bot-item-mail-sender'

export const BOT_SIDE_CHAT_NOTICE_SENDER = 'loom:side-chat'

export type LoomAuthoredMail = 'item-mail' | 'bot-request' | 'side-chat-notice'

/** The sender and payload of mail some caller wrote: it may not pose as Loom's own item mail or
 *  carry a bot request's field, which make a receiver admit the payload's image paths. */
export function callerMailProvenance(msg: {
  from: string
  payload?: string
  loomAuthored?: LoomAuthoredMail
}): string | undefined {
  const { from, payload, loomAuthored } = msg
  if (loomAuthored === 'item-mail' || loomAuthored === 'side-chat-notice') {
    return payload
  }
  if (from === BOT_ITEM_MAIL_SENDER || from === BOT_SIDE_CHAT_NOTICE_SENDER) {
    throw new OrchestrationError('invalid_argument', `${from} is Loom's own sender.`)
  }
  if (loomAuthored === 'bot-request' || !payload) {
    return payload
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    return payload
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !('botRequest' in parsed)) {
    return payload
  }
  return JSON.stringify(
    Object.fromEntries(Object.entries(parsed).filter(([key]) => key !== 'botRequest'))
  )
}
