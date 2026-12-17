// Carries confirmed requirements out, one per pipeline: places the work, has an agent lead it, checks
// what it reports, then waits for the owner. Like a round, every step starts from what the store says.
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { chatPaneKey } from '../../shared/agent-session/view/chat-pane-address'
import { errorMessage } from '../../shared/errors/error-message'
import type {
  PipelineDeliveryConfig,
  PipelineDeliveryFailure
} from '../../shared/pipelines/pipeline-delivery'
import { parsePipelineDeliveryReport } from '../../shared/pipelines/pipeline-delivery-report'
import { sliceTailAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import {
  botFailureNoticeText,
  botOwnerNoticeText,
  type BotOwnerNoticeCode
} from '../bots/bot-owner-notice-copy'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { isHostShuttingDown } from '../startup/quit/host-shutdown-state'
import { PipelineStageError, type PipelineCollector } from './pipeline-collector'
import { checkDeliveryReport } from './pipeline-delivery-check'
import {
  pipelineDeliveryCheckPost,
  pipelineDeliveryFixPost,
  pipelineDeliveryNudgePost
} from './pipeline-delivery-post'
import {
  deliveryHasWorkers,
  readDeliverySession,
  sendDeliveryRequest,
  stopDeliverySession
} from './pipeline-delivery-session'
import { PipelineDeliveryStart } from './pipeline-delivery-start'
import type { DeliveryRecord } from './pipeline-rows'
import type { PipelineStore } from './pipeline-store'

/** Longer than a finished worker's mail takes to wake the chat. */
const QUIET_FOR_MS = 60_000
/** A worker on a command that never ends would otherwise hold the work until its time limit. */
const CHECK_WORKERS_AFTER_MS = 15 * 60_000
const NO_TURN_AFTER_MS = 10 * 60_000
const MAX_NUDGES = 5
const MAX_REPAIRS = 2

export class PipelineDeliveries {
  /** Work with a step in flight; the step itself re-reads the store before it writes. */
  private readonly running = new Set<string>()
  /** Requests whose question the owner was already told about. */
  private readonly askedAbout = new Set<string>()
  private readonly start: PipelineDeliveryStart

  constructor(
    private readonly runtime: LoomRuntimeService,
    private readonly store: PipelineStore,
    collector: PipelineCollector,
    private readonly changed: () => void
  ) {
    this.start = new PipelineDeliveryStart(runtime, store, collector)
  }

  advanceSoon(deliveryId: string): void {
    if (this.running.has(deliveryId)) {
      return
    }
    this.running.add(deliveryId)
    void this.advance(deliveryId)
      .catch((error: unknown) => console.warn('[pipelines] work could not move on', error))
      .finally(() => this.running.delete(deliveryId))
  }

  private async advance(id: string): Promise<void> {
    const delivery = this.store.deliverySeen(id)
    if (delivery.status !== 'working') {
      return
    }
    try {
      const { config } = delivery
      if (!config) {
        throw new BotFailureError('pipelineDeliveryOff')
      }
      if (delivery.deadlineAt !== null && Date.now() > delivery.deadlineAt) {
        throw new BotFailureError('pipelineDeliveryTimedOut', { hours: config.maxHours })
      }
      await (delivery.requestId ? this.watch(delivery) : this.begin(delivery, config))
    } catch (error) {
      if (!isHostShuttingDown()) {
        await this.fail(delivery, error)
      }
    }
  }

  private async fail(delivery: DeliveryRecord, error: unknown): Promise<void> {
    const failure: PipelineDeliveryFailure =
      error instanceof PipelineStageError
        ? { failure: error.failure, detail: error.detail }
        : error instanceof BotFailureError
          ? { failure: error.data.botFailure, detail: null }
          : {
              failure: { code: 'pipelineDeliveryNotStarted' },
              detail: errorMessage(error).slice(0, 4_000)
            }
    if (this.store.deliveryFailed(delivery.id, failure)) {
      this.notify(delivery, 'pipelineFailed', botFailureNoticeText(failure.failure))
      this.changed()
      await this.stop(delivery.id, { chat: true })
    }
  }

  /** Ends whatever still runs for this work; its chat stays readable. */
  async stop(deliveryId: string, options: { chat: boolean }): Promise<void> {
    const { sessionId } = this.store.delivery(deliveryId)
    if (sessionId) {
      await stopDeliverySession(this.runtime, sessionId, options)
    }
  }

  private async begin(start: DeliveryRecord, config: PipelineDeliveryConfig): Promise<void> {
    const { delivery, sessionId, text } = await this.start.prepare(start, config)
    if (this.store.deliverySession(delivery.id, sessionId)) {
      await this.ask(delivery, sessionId, text, 'start')
    }
  }

  private async ask(
    delivery: DeliveryRecord,
    sessionId: string,
    text: string,
    kind: 'start' | 'nudge' | 'check' | 'repair'
  ): Promise<void> {
    const requestId = mintAgentSessionOperationId(Date.now())
    if (!this.store.deliveryAsked(delivery.id, { id: requestId, text, kind })) {
      return
    }
    await this.send(delivery, sessionId, requestId, text)
    this.changed()
  }

  private async send(
    delivery: DeliveryRecord,
    sessionId: string,
    requestId: string,
    text: string
  ): Promise<void> {
    if (delivery.workspace) {
      await sendDeliveryRequest(this.runtime, {
        deliveryId: delivery.id,
        workspaceKey: delivery.workspace.key,
        title: delivery.title,
        sessionId,
        requestId,
        text
      })
    }
  }

  // ── Watching ──

  private async watch(delivery: DeliveryRecord): Promise<void> {
    const { sessionId, requestId, requestText, requestedAt } = delivery
    if (!sessionId || !requestId || !requestText || requestedAt === null) {
      return
    }
    const now = Date.now()
    const chat = await readDeliverySession(this.runtime, sessionId, requestedAt)
    if (chat.kind === 'asking' && !this.askedAbout.has(requestId)) {
      this.askedAbout.add(requestId)
      this.notify(
        delivery,
        'pipelineDeliveryAsking',
        botOwnerNoticeText('pipelineDeliveryAskingBody', {})
      )
      this.changed()
    }
    if (chat.kind !== 'idle' || isHostShuttingDown()) {
      return
    }
    if (chat.turnEndedAt === null) {
      if (now - requestedAt > NO_TURN_AFTER_MS) {
        throw new PipelineStageError({ code: 'pipelineDeliveryStalled' }, chat.error)
      }
      if (now - requestedAt > QUIET_FOR_MS) {
        await this.send(delivery, sessionId, requestId, requestText)
      }
      return
    }
    const brief = this.store.briefAt(delivery.briefUid, delivery.briefVersion)
    const parsed = parsePipelineDeliveryReport(chat.said, {
      version: brief.version,
      acceptance: brief.content.acceptance
    })
    const scenario = this.store.get(delivery.pipelineId).config
    if (!parsed) {
      const quietFor = now - chat.turnEndedAt
      if (deliveryHasWorkers(this.runtime, sessionId)) {
        if (quietFor > CHECK_WORKERS_AFTER_MS) {
          await this.ask(delivery, sessionId, pipelineDeliveryCheckPost(scenario), 'check')
        }
        return
      }
      if (quietFor < QUIET_FOR_MS) {
        return
      }
      if (delivery.nudges >= MAX_NUDGES) {
        throw new PipelineStageError(
          { code: 'pipelineDeliveryStalled' },
          chat.error ?? sliceTailAtCodeUnitLimit(chat.said, 2_000)
        )
      }
      await this.ask(delivery, sessionId, pipelineDeliveryNudgePost(scenario), 'nudge')
      return
    }
    if (!parsed.ok) {
      await this.repair(delivery, sessionId, parsed.errors)
      return
    }
    const { report } = parsed
    if (report.status === 'failed') {
      throw new PipelineStageError({ code: 'pipelineDeliveryGaveUp' }, report.summary)
    }
    if (report.status === 'needs_change') {
      if (this.store.deliveryNeedsChange(delivery.id, report.summary)) {
        this.notify(delivery, 'pipelineDeliveryReturned', report.summary)
        this.changed()
        await this.stop(delivery.id, { chat: true })
      }
      return
    }
    const checked = await checkDeliveryReport(this.runtime, delivery, report)
    if (!checked.ok) {
      await this.repair(delivery, sessionId, checked.errors)
      return
    }
    if (this.store.deliveryDone(delivery.id, checked.result)) {
      const { acceptance } = checked.result
      this.notify(
        delivery,
        'pipelineDeliveryReady',
        botOwnerNoticeText('pipelineDeliveryReadyBody', {
          passed: acceptance.filter((entry) => entry.outcome === 'passed').length,
          total: acceptance.length
        })
      )
      this.changed()
      await this.stop(delivery.id, { chat: false })
    }
  }

  private async repair(
    delivery: DeliveryRecord,
    sessionId: string,
    errors: readonly string[]
  ): Promise<void> {
    if (delivery.repairs >= MAX_REPAIRS) {
      throw new PipelineStageError(
        { code: 'pipelineDeliveryUnreadable', params: { times: MAX_REPAIRS } },
        errors.join('\n')
      )
    }
    const scenario = this.store.get(delivery.pipelineId).config
    await this.ask(delivery, sessionId, pipelineDeliveryFixPost(scenario, errors), 'repair')
  }

  private notify(delivery: DeliveryRecord, code: BotOwnerNoticeCode, body: string): void {
    const pipeline = this.store.get(delivery.pipelineId).config.name
    const { workspace, sessionId } = this.store.delivery(delivery.id)
    runtimeBotOwnerNotice(this.runtime).notify({
      id: `pipeline-work:${delivery.id}:${code}:${delivery.requestId ?? delivery.attempt}`,
      title: botOwnerNoticeText(code, { pipeline, title: delivery.title }),
      body: body.slice(0, 500),
      ...(workspace && sessionId
        ? { worktreeId: workspace.key, paneKey: chatPaneKey(sessionId) }
        : {})
    })
  }
}
