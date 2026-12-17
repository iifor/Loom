// Moves one round on: collect, open the read-only room, read its briefs, ask for one fix, then wait for
// the owner. Every step starts from what the store says, so a restart picks up where the file stands.
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { botGroupRoomPaneKey } from '../../shared/bots/bot-notification-pane-keys'
import { errorMessage } from '../../shared/errors/error-message'
import { parsePipelineBriefs } from '../../shared/pipelines/pipeline-brief'
import type { PipelineFailure } from '../../shared/pipelines/pipeline-records'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import { runtimeBotGroups } from '../bots/bot-group-runtime'
import { botFailureNoticeText, botOwnerNoticeText } from '../bots/bot-owner-notice-copy'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { isHostShuttingDown } from '../startup/quit/host-shutdown-state'
import { PipelineStageError, type PipelineCollector } from './pipeline-collector'
import {
  pipelineBriefFixPost,
  pipelineCarryOnPost,
  pipelineDiscussionPost,
  pipelineMaterialsThatFit
} from './pipeline-discussion-post'
import { openPipelineRoom, readPipelineRoom } from './pipeline-room'
import type { CycleRecord } from './pipeline-rows'
import type { PipelineStore } from './pipeline-store'

/** A turn's error can land just before its retry, so a quiet room gets this long. */
const STALL_AFTER_MS = 2 * 60_000
/** Longer than the room takes to save a turn's end and pass the turn on. */
const CUT_OFF_AFTER_MS = 30_000
const CUT_OFF_RECHECK_MS = 10_000
const MAX_CARRY_ONS = 3

export class PipelineRounds {
  /** Rounds with a step in flight; the step itself re-reads the store before it writes. */
  private readonly running = new Set<string>()

  constructor(
    private readonly runtime: LoomRuntimeService,
    private readonly store: PipelineStore,
    private readonly collector: PipelineCollector,
    private readonly changed: () => void
  ) {}

  private get groups() {
    return runtimeBotGroups(this.runtime)
  }

  advanceSoon(cycleId: string): void {
    if (this.running.has(cycleId)) {
      return
    }
    this.running.add(cycleId)
    void this.advance(cycleId)
      .catch((error: unknown) => console.warn('[pipelines] a round could not move on', error))
      .finally(() => this.running.delete(cycleId))
  }

  private async advance(cycleId: string): Promise<void> {
    let cycle = this.store.cycle(cycleId)
    try {
      if (cycle.status === 'collecting') {
        cycle = await this.collect(cycle)
        this.changed()
      }
      if (cycle.status === 'discussing') {
        await this.discuss(cycle)
      }
    } catch (error) {
      this.fail(cycle, error)
    }
  }

  private fail(cycle: CycleRecord, error: unknown): void {
    const stage = cycle.status === 'collecting' ? 'collect' : 'discuss'
    const known =
      error instanceof PipelineStageError
        ? { failure: error.failure, detail: error.detail }
        : error instanceof BotFailureError
          ? { failure: error.data.botFailure, detail: null }
          : {
              failure: {
                code: stage === 'collect' ? 'pipelineCollectFailed' : 'pipelineDiscussionFailed'
              } as const,
              detail: errorMessage(error).slice(0, 4_000)
            }
    const failure: PipelineFailure = { stage, ...known }
    if (this.store.fail(cycle.id, failure)) {
      this.notify(
        this.store.cycle(cycle.id),
        botOwnerNoticeText('pipelineFailed', { pipeline: cycle.config.name }),
        botFailureNoticeText(failure.failure)
      )
      this.changed()
    }
  }

  private async collect(cycle: CycleRecord): Promise<CycleRecord> {
    const { config, pipelineId, number } = cycle
    const output = await this.collector.collect(config.collect, {
      pipeline: { id: pipelineId, name: config.name },
      round: number
    })
    return this.store.finishCollect(cycle.id, output, pipelineMaterialsThatFit)
  }

  private async discuss(cycle: CycleRecord): Promise<void> {
    let current = cycle
    if (!current.groupId) {
      const { group, threadId } = await openPipelineRoom(
        this.groups,
        current.config,
        current.number
      )
      this.store.roomOpened(current.id, group.id, threadId ?? null)
      current = this.store.cycle(current.id)
    }
    if (!current.requestMessageId || !this.groups.store.message(current.requestMessageId)) {
      const text = pipelineDiscussionPost({
        config: current.config,
        cycleNumber: current.number,
        materials: this.store.materials(current.id),
        open: this.store.revisable(current.id),
        comment: this.store.sentBackWith(current.id)
      })
      await this.post(current, text, false)
      return
    }
    let room = await readPipelineRoom(this.groups, current)
    if (room.kind === 'interrupted') {
      // Looked at twice, so a turn ending right now is never taken for one cut off.
      await sleep(CUT_OFF_RECHECK_MS, undefined, { ref: false })
      current = this.store.cycle(current.id)
      if (isHostShuttingDown() || current.status !== 'discussing') {
        return
      }
      room = await readPipelineRoom(this.groups, current)
    }
    if (room.kind === 'ended') {
      await this.settleDiscussion(current, room.reply)
    } else if (room.kind === 'interrupted') {
      if (Date.now() - room.since > CUT_OFF_AFTER_MS) {
        if (room.carriedOn >= MAX_CARRY_ONS) {
          throw new PipelineStageError({ code: 'pipelineDiscussionStalled' }, null)
        }
        await this.post(current, pipelineCarryOnPost(current.config), false)
      }
    } else if (room.kind === 'stalled' && Date.now() - room.since > STALL_AFTER_MS) {
      throw new PipelineStageError({ code: 'pipelineDiscussionStalled' }, room.detail)
    }
  }

  private async post(cycle: CycleRecord, text: string, repair: boolean): Promise<void> {
    const { groupId } = cycle
    const messageId = randomUUID()
    if (!groupId || !this.store.requestPosted(cycle.id, messageId, repair)) {
      return
    }
    const { revision } = this.groups.store.get(groupId)
    await this.groups.send({
      groupId,
      ...(cycle.threadId ? { threadId: cycle.threadId } : {}),
      revision,
      messageId,
      text
    })
    this.changed()
  }

  private async settleDiscussion(cycle: CycleRecord, reply: string): Promise<void> {
    const parsed = parsePipelineBriefs(reply, {
      materials: new Set(this.store.materials(cycle.id).map((item) => item.number)),
      revisable: new Set(this.store.revisable(cycle.id).map((brief) => brief.number))
    })
    if (!parsed.ok) {
      if (cycle.repairs > 0) {
        throw new PipelineStageError({ code: 'pipelineBriefsUnreadable' }, parsed.errors.join('\n'))
      }
      await this.post(cycle, pipelineBriefFixPost(cycle.config, parsed.errors), true)
      return
    }
    if (!this.store.finishDiscussion(cycle.id, parsed)) {
      return
    }
    const done = this.store.cycle(cycle.id)
    if (done.status === 'confirming') {
      this.notify(
        done,
        botOwnerNoticeText('pipelineConfirm', {
          pipeline: cycle.config.name,
          briefs: parsed.briefs.length
        }),
        botOwnerNoticeText('pipelineConfirmBody', { round: cycle.number })
      )
    }
    this.changed()
  }

  private notify(cycle: CycleRecord, title: string, body: string): void {
    const group = this.groups.store.list().find((entry) => entry.id === cycle.groupId)
    runtimeBotOwnerNotice(this.runtime).notify({
      id: `pipeline:${cycle.id}:${cycle.status}:${cycle.requestMessageId ?? ''}`,
      title,
      body,
      ...(group
        ? {
            worktreeId: folderWorkspaceKey(group.folderWorkspaceId),
            paneKey: botGroupRoomPaneKey(group.id)
          }
        : {})
    })
  }
}
