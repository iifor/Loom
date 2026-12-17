// Owner notices (a banner here and a phone push) in this host's UI language, as its other
// notifications are; a headless host sends the English.
import {
  BOT_FAILURE_COPY,
  botFailureEnglish,
  type BotFailure
} from '../../shared/bots/bot-failure-copy'
import { englishTranslate } from '../../shared/i18n/english-translate'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'

export const BOT_OWNER_NOTICE_COPY = {
  couldNotFinish: "{{bot}} couldn't finish",
  turnEnded: '"{{automation}}" ended before it finished.',
  folderMissing: '"{{automation}}" couldn\'t start because the bot\'s folder is missing.',
  sessionRefused: '"{{automation}}" couldn\'t start.',
  askedYou: '{{bot}} asked you',
  accessAsked: '{{person}} asked to use {{bot}}',
  webhookNeedsLook: "{{bot}}'s webhook needs a look",
  webhookRefusals:
    '"{{automation}}" refused {{refused}} calls in the last 10 minutes. If you don\'t expect them, pause it.',
  webhookHourlyCap:
    '"{{automation}}" reached its {{limit}} runs an hour; more calls wait. To stop them, pause it.',
  pipelineConfirm: '{{pipeline}}: {{briefs}} briefs to confirm',
  pipelineConfirmBody: 'Round {{round}} finished its discussion.',
  pipelineFailed: '{{pipeline}} needs a look',
  pipelineDeliveryReady: '{{pipeline}}: "{{title}}" is ready for you',
  pipelineDeliveryReadyBody: '{{passed}} of {{total}} criteria passed.',
  pipelineDeliveryAsking: '{{pipeline}}: "{{title}}" asks you something',
  pipelineDeliveryAskingBody: 'Its chat waits for your answer.',
  pipelineDeliveryReturned: '{{pipeline}}: "{{title}}" went back to discussion',
  pipelineReleaseRisksBody:
    '{{passed}} of {{total}} criteria passed. Releasing it needs your permission for risky changes.',
  pipelineReleased: '{{pipeline}}: "{{title}}" is live',
  pipelineRolledBack: '{{pipeline}}: "{{title}}" was rolled back',
  pipelineReleaseStuck: '{{pipeline}}: look at what is live for "{{title}}"'
} as const

export type BotOwnerNoticeCode = keyof typeof BOT_OWNER_NOTICE_COPY

export function botOwnerNoticeText(
  code: BotOwnerNoticeCode,
  values: Record<string, string | number>
): string {
  const english = BOT_OWNER_NOTICE_COPY[code]
  const translate = getRuntimeDesktopSurface().translateNotification
  return translate
    ? translate(`bots.notices.${code}`, english, values)
    : englishTranslate(code, english, values)
}

/** A coded failure in this host's UI language. */
export function botFailureNoticeText(failure: BotFailure): string {
  const english = botFailureEnglish(failure)
  return (
    getRuntimeDesktopSurface().translateNotification?.(
      `bots.failures.${failure.code}`,
      BOT_FAILURE_COPY[failure.code],
      failure.params ?? {}
    ) ?? english
  )
}
