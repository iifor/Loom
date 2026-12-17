// A round's discussion room: which groups may hold one, opening it read-only, and reading how it ended.
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  botGroupCompletedReply,
  type BotGroup,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import { botGroupTurnHasSavedEnd } from '../../shared/bots/bot-group-turn-end'
import { lookAroundSupported } from '../../shared/bots/bot-look-around'
import { BOT_NAME_MAX_LENGTH } from '../../shared/bots/bot-record-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { PipelineConfig, PipelineDiscussion } from '../../shared/pipelines/pipeline-records'
import { botTurns } from '../bots/bot-automation-sessions'
import { botChatReads } from '../bots/bot-chat-reads'
import type { BotGroupRuntime } from '../bots/bot-group-runtime'
import { pipelineCarryOnPost } from './pipeline-discussion-post'
import type { CycleRecord } from './pipeline-rows'

function requireReadableBots(groups: BotGroupRuntime, botIds: readonly string[]): void {
  const bots = groups.runtime.bots.list()
  for (const id of botIds) {
    const bot = bots.find((entry) => entry.id === id)
    if (!bot || bot.paused) {
      throw new BotFailureError('pipelineBotUnavailable', { bot: bot?.name ?? id })
    }
    if (!lookAroundSupported(bot.agent)) {
      throw new BotFailureError('pipelineBotUnsupported', { bot: bot.name })
    }
  }
}

/** Throws why this discussion can't run as configured. */
export function assertPipelineDiscussion(
  groups: BotGroupRuntime,
  discussion: PipelineDiscussion
): void {
  if (discussion.kind === 'temporary') {
    const ids = [discussion.moderatorBotId, ...discussion.members.map((member) => member.botId)]
    if (new Set(ids).size !== ids.length) {
      throw new BotFailureError('groupBotTwice')
    }
    requireReadableBots(groups, ids)
    return
  }
  const group = groups.store.list().find((entry) => entry.id === discussion.groupId)
  if (!group) {
    throw new BotFailureError('pipelineGroupGone')
  }
  if (group.replyMode.kind !== 'discussion') {
    throw new BotFailureError('pipelineGroupNotDiscussion', { group: group.name })
  }
  const ids = group.members.map((member) => member.botId)
  const moderator = group.replyMode.moderatorBotId
  if (!moderator || !ids.includes(moderator) || ids.length < 2) {
    throw new BotFailureError('pipelineGroupNoModerator', { group: group.name })
  }
  if (group.remoteMembers?.length) {
    throw new BotFailureError('pipelineGroupRemoteBots', { group: group.name })
  }
  requireReadableBots(groups, ids)
}

export type PipelineRoom = { group: BotGroup; threadId: string | undefined }

/** A standing group gets a new read-only thread; otherwise a new read-only group is made. */
export async function openPipelineRoom(
  groups: BotGroupRuntime,
  config: PipelineConfig,
  cycleNumber: number
): Promise<PipelineRoom> {
  const { discussion } = config
  assertPipelineDiscussion(groups, discussion)
  if (discussion.kind === 'group') {
    return groups.newThread(discussion.groupId, { readOnly: true })
  }
  const suffix = ` #${cycleNumber}`
  const group = await groups.create(
    {
      name: `${sliceAtCodeUnitLimit(config.name, BOT_NAME_MAX_LENGTH - suffix.length)}${suffix}`,
      botIds: [discussion.moderatorBotId, ...discussion.members.map((member) => member.botId)]
    },
    { readOnly: true }
  )
  const roles = discussion.members.flatMap(({ botId, role }) => (role ? [[botId, role]] : []))
  const ready = await groups.update({
    groupId: group.id,
    revision: group.revision,
    replyMode: {
      kind: 'discussion',
      moderatorBotId: discussion.moderatorBotId,
      pauseAfterRounds: discussion.rounds,
      ...(roles.length > 0 ? { roles: Object.fromEntries(roles) } : {})
    }
  })
  return { group: ready, threadId: undefined }
}

export type PipelineRoomState =
  | { kind: 'talking' }
  | { kind: 'ended'; reply: string }
  /** Loom or the agent died mid-turn, so no one was there to pass the turn on. */
  | { kind: 'interrupted'; since: number; carriedOn: number }
  /** Nobody is speaking and nobody will: the last turn failed, or the room is gone. */
  | { kind: 'stalled'; since: number; detail: string | null }

const PAUSED = 'discussion-paused:'

/** A turn the room still shows as open that nothing is running: Loom died before it could end. */
function abandoned(groups: BotGroupRuntime, { operationId, sessionId }: BotGroupTurn): boolean {
  return (
    !groups.deliveries.has(operationId) &&
    groups.store.pendingContext(operationId) === null &&
    !botTurns.running(sessionId)
  )
}

/** Where the discussion the round's latest post opened stands now. */
export async function readPipelineRoom(
  groups: BotGroupRuntime,
  cycle: Pick<CycleRecord, 'config' | 'groupId' | 'threadId' | 'requestMessageId'>
): Promise<PipelineRoomState> {
  const { groupId, requestMessageId } = cycle
  const threadId = cycle.threadId ?? undefined
  const group = groups.store.list().find((entry) => entry.id === groupId)
  if (!groupId || !group || (threadId && !group.threads?.some((entry) => entry.id === threadId))) {
    return { kind: 'stalled', since: 0, detail: null }
  }
  const request = requestMessageId ? groups.store.message(requestMessageId) : null
  if (!request) {
    return { kind: 'talking' }
  }
  const all = groups.store.roomMessages(groupId, threadId, 1_000)
  const lines = all.filter((message) => message.sequence >= request.sequence)
  const pause = lines.findLast((message) => message.pausedAfter !== undefined)
  const latest = lines.at(-1)
  if (pause && latest === pause && pause.id.startsWith(PAUSED)) {
    const operationId = pause.id.slice(PAUSED.length)
    const turn = groups.store
      .operationMessage(operationId)
      ?.turns.find((entry) => entry.operationId === operationId)
    if (turn) {
      const items = turn.frozenItems
        ? turn.frozenItems
        : (await botChatReads(groups.runtime).turnItems(turn.sessionId, [turn])).get(operationId)
      const reply = (items && botGroupCompletedReply(items)?.full) ?? turn.reply ?? ''
      return { kind: 'ended', reply }
    }
  }
  const cutOff = latest?.turns.some(
    (turn) =>
      turn.outcome === 'interruption' ||
      (!turn.error && !botGroupTurnHasSavedEnd(turn) && abandoned(groups, turn))
  )
  if (latest && cutOff) {
    const carryOn = pipelineCarryOnPost(cycle.config)
    const carriedOn = all.filter(
      ({ author, text }) => author.kind === 'owner' && text === carryOn
    ).length
    return { kind: 'interrupted', since: latest.createdAt, carriedOn }
  }
  const over = (latest?.turns ?? []).every((turn) => turn.error || botGroupTurnHasSavedEnd(turn))
  return latest && over
    ? {
        kind: 'stalled',
        since: latest.createdAt,
        detail: latest.turns.find((turn) => turn.error)?.error ?? null
      }
    : { kind: 'talking' }
}
