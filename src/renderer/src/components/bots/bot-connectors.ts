import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { ComponentType } from 'react'
import { translate } from '@/i18n/i18n'
import { useBotDiscord } from '@/lib/bot-discord-state'
import { useBotGitHub } from '@/lib/bot-github-state'
import { useBotLinear } from '@/lib/bot-linear-state'
import { useBotTelegram } from '@/lib/bot-telegram-state'
import {
  botDiscordServers,
  botLinearWorkspaces,
  botSlackApps,
  botTelegramBots,
  type Bot
} from '../../../../shared/bot-types'
import { GoogleIcon } from '../icons/GoogleIcon'
import { TelegramIcon } from '../icons/TelegramIcon'

export type BotConnector = {
  id: 'slack' | 'discord' | 'telegram' | 'google' | 'linear' | 'github' | 'webhooks'
  label: string
  Icon: ComponentType<{ className?: string }>
  /** False shows the connector as "Coming soon"; see useBotConnectorAvailable for Linear and GitHub. */
  available: boolean
  /** link: an account the connector list links. chat: set up by asking the bot in its Chat. */
  add: 'link' | 'chat'
}

/** Where people can reach a bot, in the order every connector list shows them. */
export const BOT_CONNECTORS: readonly BotConnector[] = [
  {
    id: 'telegram',
    get label() {
      return translate('bots.telegram.serviceName', 'Telegram')
    },
    Icon: TelegramIcon,
    available: true,
    add: 'link'
  },
  { id: 'google', label: 'Google', Icon: GoogleIcon, available: true, add: 'link' }
]

/** The connectors that link an account, for lists of linked accounts across bots. */
export const ACCOUNT_CONNECTORS = BOT_CONNECTORS.filter((connector) => connector.add === 'link')

/** Whether an account connector can be added now on the host: Linear, GitHub and Discord also wait for its cloud. */
export function useBotConnectorAvailable(
  hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
): (connector: BotConnector) => boolean {
  const linear = useBotLinear(hostId)
  const github = useBotGitHub(hostId)
  const discord = useBotDiscord(hostId)
  const telegram = useBotTelegram(hostId)
  const cloudOn = {
    linear: cloudHasIt(linear.status),
    github: cloudHasIt(github.status),
    discord: discord.status === 'ready' && discord.discord.allowed,
    telegram: telegram.status === 'ready'
  }
  return (connector) =>
    connector.available &&
    connector.add === 'link' &&
    (connector.id === 'linear' ||
    connector.id === 'github' ||
    connector.id === 'discord' ||
    connector.id === 'telegram'
      ? cloudOn[connector.id]
      : true)
}

/** The same test the bot's Connectors settings use, for connectors a bot's own record shows. */
export function connectorAdded(bot: Bot, id: BotConnector['id']): boolean {
  return (
    (id === 'slack' && botSlackApps(bot).length > 0) ||
    (id === 'discord' && botDiscordServers(bot).length > 0) ||
    (id === 'telegram' && botTelegramBots(bot).length > 0) ||
    (id === 'linear' && botLinearWorkspaces(bot).length > 0) ||
    (id === 'github' && bot.github !== null) ||
    (id === 'google' && bot.google === true)
  )
}

/** A computer's line for a connector whose links live on its bots. */
export function botsLinkSummary(bots: readonly Bot[], id: 'discord' | 'telegram'): string {
  return bots.some((bot) => connectorAdded(bot, id))
    ? translate('settings.bots.slackConnected', 'Connected')
    : id === 'discord'
      ? translate('settings.bots.noDiscordBots', 'No bots on Discord yet')
      : translate('settings.bots.noTelegramBots', 'No bots on Telegram yet')
}

/**
 * One bot's connectors: which can be added and which it has. Webhooks count once the bot's host
 * answers with its hooks; until then, or with webhooks off, they're not offered.
 */
export function useBotConnectorState(bot: Bot): {
  /** The registry, less webhooks while they aren't offered. */
  catalog: readonly BotConnector[]
  available: (connector: BotConnector) => boolean
  added: (connector: BotConnector) => boolean
} {
  const accountAvailable = useBotConnectorAvailable(bot.hostId)
  return {
    catalog: BOT_CONNECTORS.filter(
      (connector) => connector.id !== 'telegram' || accountAvailable(connector)
    ),
    available: accountAvailable,
    added: (connector) => connectorAdded(bot, connector.id)
  }
}

function cloudHasIt(status: 'loading' | 'off' | 'ready' | 'failed'): boolean {
  return status === 'ready' || status === 'failed'
}

/** The action that adds access to a connected account connector, on its chat card and its row: GitHub's
 *  install page adds repositories or organizations, Slack and Linear another workspace. */
export function connectorAddAccessLabel(id: 'slack' | 'linear' | 'github' | 'discord'): string {
  if (id === 'github') {
    return translate('bots.connectors.addGitHubAccess', 'Add repositories or organizations')
  }
  if (id === 'discord') {
    return translate('bots.connectors.addAnotherServer', 'Add another server')
  }
  return translate('bots.connectors.addAnotherWorkspace', 'Add another workspace')
}
