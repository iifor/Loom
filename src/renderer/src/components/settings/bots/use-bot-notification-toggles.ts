import { useTranslate } from '@/i18n/use-translate'
import type { Bot, BotNotifications } from '../../../../../shared/bot-types'

export type BotNotificationToggle = {
  key: keyof BotNotifications
  label: string
  description: string
}

/** The bot's three notification switches with their descriptions, in order. */
export function useBotNotificationToggles(bot: Bot): BotNotificationToggle[] {
  const t = useTranslate()
  return [
    {
      key: 'needsPermission',
      label: t('settings.bots.notifyNeedsPermission', 'Needs permission'),
      description: t(
        'settings.bots.notifyNeedsPermissionDescription',
        'When the bot or a worker needs your approval.',
        { name: bot.name }
      )
    },
    {
      key: 'taskComplete',
      label: t('settings.bots.notifyTaskComplete', 'Task complete'),
      description: t(
        'settings.bots.notifyTaskCompleteDescription',
        'When a thread, automation or worker finishes.'
      )
    },
    {
      key: 'couldNotFinish',
      label: t('settings.bots.notifyCouldNotFinish', 'Couldn’t finish'),
      description: t(
        'settings.bots.notifyCouldNotFinishDescription',
        'An automation run or worker fails.'
      )
    }
  ]
}
