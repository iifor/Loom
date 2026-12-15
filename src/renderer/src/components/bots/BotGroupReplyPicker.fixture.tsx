import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { mascotAvatar, type BotMascotId } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { BotGroupReplyPicker } from './BotGroupReplyPicker'

function bot(id: string, name: string, mascot: BotMascotId, agent: Bot['agent']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent,
    avatar: mascotAvatar(mascot),
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: 1,
    updatedAt: 1
  }
}

const BOTS = [
  bot('skeptic', 'Skeptic', 'K2', 'claude'),
  bot('builder', 'Builder', 'H1', 'codex'),
  bot('outsider', 'Outsider', 'B1', 'claude')
]

const GROUP: BotGroup = {
  id: 'ideas',
  name: 'Ideas',
  hostId: 'local',
  revision: 1,
  folder: 'group-ideas',
  folderWorkspaceId: 'fw-ideas',
  createdAt: 1,
  members: BOTS.map(({ id }) => ({ botId: id, sessionId: `s-${id}` })),
  replyMode: { kind: 'discussion' }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// Found by place, not words: fixtures render in the reader's language.
function openMenu(frame: HTMLElement): void {
  const trigger = frame.querySelector('button')
  if (!trigger) {
    throw new Error('Replies trigger missing')
  }
  trigger.click()
}

const picker = {
  width: 420,
  setup: () => stubBots(BOTS),
  render: () => (
    <div className="flex h-80 items-end p-3">
      <BotGroupReplyPicker group={GROUP} draft="" onChange={() => {}} />
    </div>
  )
}

export const discussionMenu = defineFixture({
  ...picker,
  interact: openMenu
})

export const discussionFormat = defineFixture({
  ...picker,
  width: 640,
  interact: async (frame) => {
    openMenu(frame)
    await pause(150)
    const rows = document.querySelectorAll<HTMLButtonElement>(
      '[data-slot="popover-content"] button'
    )
    Array.from(rows).at(-1)?.click()
    await pause(150)
  }
})

export const discussionModerated = defineFixture({
  ...picker,
  width: 640,
  render: () => (
    <div className="flex h-80 items-end p-3">
      <BotGroupReplyPicker
        group={{
          ...GROUP,
          replyMode: {
            kind: 'discussion',
            moderatorBotId: 'outsider',
            background: 'Loom is a desktop app for running coding agents side by side.',
            roles: {
              skeptic: 'Devil’s advocate: challenge the consensus forming in the room.'
            }
          }
        }}
        draft=""
        onChange={() => {}}
      />
    </div>
  ),
  interact: discussionFormat.interact
})
