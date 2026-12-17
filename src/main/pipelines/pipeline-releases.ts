// Puts results live, one at a time: checks the result, waits for the owner's yes, runs the script,
// looks at what is live, and puts the old version back when that look fails. Checks may run again
// after a restart; a step that changes what is live never does.
import { BotFailureError, type BotFailureCode } from '../../shared/bots/bot-failure-copy'
import {
  PipelineDeployOutput,
  PipelineStepOutput
} from '../../shared/pipelines/pipeline-release-output'
import type { PipelineReleaseVerdict } from '../../shared/pipelines/pipeline-release'
import {
  judgeLive,
  previewBreaksSomething,
  withSecondLook
} from '../../shared/pipelines/pipeline-release-judge'
import { botOwnerNoticeText } from '../bots/bot-owner-notice-copy'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { isHostShuttingDown } from '../startup/quit/host-shutdown-state'
import { PipelineStageError } from './pipeline-collector'
import { isPipelineRefusal, pipelineFailureOf } from './pipeline-failure'
import { PipelineReleaseCheck } from './pipeline-release-check'
import { PipelineReleaseNotices } from './pipeline-release-notices'
import { pipelinePreviewBrokeComment } from './pipeline-release-post'
import { PipelineReleasePreviews } from './pipeline-release-preview'
import type { ReleaseRecord } from './pipeline-release-row'
import type { PipelineReleaseScripts } from './pipeline-release-scripts'
import { PipelineReleaseVerify } from './pipeline-release-verify'
import type { DeliveryRecord } from './pipeline-rows'
import type { PipelineStore } from './pipeline-store'

export class PipelineReleases {
  private readonly running = new Set<string>()
  private readonly waitingOnOwner = new Set<string>()
  private readonly before: PipelineReleaseCheck
  private readonly after: PipelineReleaseVerify
  private readonly previews: PipelineReleasePreviews
  private readonly notices: PipelineReleaseNotices

  constructor(
    runtime: LoomRuntimeService,
    private readonly store: PipelineStore,
    readonly scripts: PipelineReleaseScripts,
    private readonly moved: () => void
  ) {
    this.before = new PipelineReleaseCheck(runtime, store, scripts)
    this.after = new PipelineReleaseVerify(runtime, store, scripts)
    this.notices = new PipelineReleaseNotices(runtime, store)
    this.previews = new PipelineReleasePreviews(store, scripts, {
      busy: (id) => this.running.has(id),
      stopLook: (id) => this.after.stop(id)
    })
  }

  asks(releaseId: string): boolean {
    return this.waitingOnOwner.has(releaseId)
  }

  /** Only the steps that change nothing live; those that do start from `deploy` and `rollBack`. */
  advanceAll(): void {
    for (const { id, status } of this.store.releasesIn('checking', 'verifying')) {
      this.once(id, () => (status === 'checking' ? this.check(id) : this.lookAtLive(id)))
    }
    this.previews.discardOver()
  }

  private once(id: string, step: () => Promise<void>): void {
    if (this.running.has(id)) {
      return
    }
    this.running.add(id)
    void step()
      .catch((error: unknown) => console.warn('[pipelines] a release could not move on', error))
      .finally(() => {
        this.running.delete(id)
        this.previews.discardOver()
      })
  }

  /** Tells the owner about each release that was cut off while it changed what is live. */
  reportInterrupted(): void {
    for (const release of this.store.interruptedReleases()) {
      this.notices.notifyStuck(release.id)
    }
  }

  // ── Before ──

  private async check(id: string): Promise<void> {
    const release = this.store.release(id)
    const delivery = this.store.delivery(release.deliveryId)
    if (release.status !== 'checking') {
      return
    }
    try {
      if (release.digest !== null) {
        return await this.lookAtPreview(release, delivery)
      }
      const found = await this.before.run(release, delivery)
      if (isHostShuttingDown()) {
        return
      }
      if ('fix' in found) {
        this.mustFix(release, delivery, found.fix)
      } else if (this.store.releaseFound(id, found)) {
        // Without a preview there is nothing to look at before it is live.
        if (!found.prepared?.url || release.config.verify === null) {
          this.nowReady(id, null)
        }
        this.moved()
      }
    } catch (error) {
      if (
        !isHostShuttingDown() &&
        this.store.releaseBlocked(id, pipelineFailureOf(error, 'pipelineReleaseNotChecked'))
      ) {
        this.notices.notify(release, 'pipelineFailed', this.notices.failureText(id))
        this.moved()
        await this.after.stop(id)
      }
    }
  }

  private async lookAtPreview(release: ReleaseRecord, delivery: DeliveryRecord): Promise<void> {
    const seen = await this.after.look(release, delivery, this.before.input(release, delivery))
    if (seen === 'asking') {
      this.nowAsking(release)
      return
    }
    this.waitingOnOwner.delete(release.id)
    if (seen === null || isHostShuttingDown()) {
      return
    }
    await this.after.stop(release.id)
    if (previewBreaksSomething(seen)) {
      const scenario = this.store.get(release.pipelineId).config
      this.mustFix(release, delivery, pipelinePreviewBrokeComment(scenario, seen))
    } else {
      this.nowReady(release.id, seen)
      this.moved()
    }
  }

  private nowReady(id: string, before: PipelineReleaseVerdict | null): void {
    if (this.store.releaseReady(id, before)) {
      this.notices.notifyReady(this.store.release(id))
    }
  }

  /** Back to the work, unless Loom itself has sent it back as often as the settings allow. */
  private mustFix(release: ReleaseRecord, delivery: DeliveryRecord, comment: string): void {
    if (this.store.autoSendBacks(delivery.id) >= (delivery.config?.maxSendBacks ?? 0)) {
      throw new PipelineStageError({ code: 'pipelineReleaseRefused' }, comment)
    }
    if (this.store.release(release.id).status === 'checking') {
      this.store.requeueDelivery(delivery.id, comment, 'loom')
      this.moved()
    }
  }

  // ── The owner's yes ──

  /** Only if what they saw is still what would go live; otherwise it is checked again first. */
  async approve(
    deliveryId: string,
    digest: string,
    risksAccepted: boolean,
    by: string
  ): Promise<void> {
    const release = this.store.latestRelease(deliveryId)
    if (release?.status !== 'ready') {
      throw new BotFailureError('pipelineDeliveryMoved')
    }
    if (!(await this.before.stillTheSame(release))) {
      const { config } = this.store.get(release.pipelineId)
      const failure = { code: 'pipelineReleaseChanged' as const }
      this.store.releaseBlocked(release.id, { failure, detail: null })
      if (config.release) {
        this.store.checkReleaseAgain(deliveryId, config.release, 'loom')
      }
      this.moved()
      throw new BotFailureError('pipelineReleaseChanged')
    }
    const approved = this.store.approveRelease(deliveryId, digest, risksAccepted, by)
    this.once(approved.id, () => this.deploy(approved))
    this.moved()
  }

  private async deploy(release: ReleaseRecord): Promise<void> {
    const { id, config } = release
    const delivery = this.store.delivery(release.deliveryId)
    try {
      const deploy = await this.scripts.require(config.deploy, 'deploy', true)
      if (deploy.hash !== release.deployHash) {
        throw new BotFailureError('pipelineReleaseChanged')
      }
      const said = await this.scripts.run(
        config.deploy,
        'deploy',
        { ...this.before.input(release, delivery), allowed: release.risks },
        PipelineDeployOutput
      )
      if (isHostShuttingDown()) {
        return
      }
      if (said.status !== 'ok') {
        throw new PipelineStageError({ code: 'pipelineReleaseNothingLive' }, said.summary)
      }
      this.store.releaseDeployed(id, said, config.verify !== null)
      if (config.verify === null) {
        this.notices.notify(release, 'pipelineReleased', said.summary)
      }
    } catch (error) {
      if (isHostShuttingDown()) {
        return
      }
      if (isPipelineRefusal(error)) {
        this.store.releaseFailed(id, pipelineFailureOf(error, 'pipelineReleaseNothingLive'))
        this.notices.notify(release, 'pipelineFailed', this.notices.failureText(id))
      } else {
        this.store.releaseStuck(id, pipelineFailureOf(error, 'pipelineReleaseUnknown'))
        this.notices.notifyStuck(id)
      }
    }
    this.moved()
  }

  // ── After ──

  private async lookAtLive(id: string): Promise<void> {
    const release = this.store.release(id)
    const delivery = this.store.delivery(release.deliveryId)
    let verdict: PipelineReleaseVerdict
    try {
      const seen = await this.after.look(release, delivery, {
        ...this.before.input(release, delivery)
      })
      if (seen === 'asking') {
        this.nowAsking(release)
        return
      }
      this.waitingOnOwner.delete(id)
      if (seen === null || isHostShuttingDown()) {
        return
      }
      verdict = seen
    } catch (error) {
      if (isHostShuttingDown()) {
        return
      }
      this.store.releaseStuck(id, pipelineFailureOf(error, 'pipelineReleaseUnchecked'))
      this.notices.notifyStuck(id)
      this.moved()
      await this.after.stop(id)
      return
    }
    await this.after.stop(id)
    const { firstLook } = release
    const whole = firstLook ? withSecondLook(firstLook, verdict) : verdict
    const judged = judgeLive(whole, release.before)
    if (judged === 'fine') {
      if (this.store.releaseVerified(id, whole)) {
        this.notices.notify(release, 'pipelineReleased', whole.summary)
      }
    } else if (!firstLook && whole.outcome === 'failed') {
      this.store.lookAgain(id, whole)
    } else if (judged === 'unclear') {
      const failed = whole.outcome === 'failed'
      this.endsStuck(id, failed ? 'pipelineReleaseUnclear' : 'pipelineReleaseUnchecked', whole)
    } else if (!(await this.scripts.canRollBack(release.config))) {
      this.endsStuck(id, 'pipelineReleaseBroken', whole)
    } else if (this.store.rollBackFailedCheck(id, whole)) {
      this.moved()
      await this.rollBack(id)
    }
    this.moved()
  }

  private endsStuck(id: string, code: BotFailureCode, verdict: PipelineReleaseVerdict): void {
    this.store.releaseStuck(id, { failure: { code }, detail: verdict.summary || null }, verdict)
    this.notices.notifyStuck(id)
  }

  private nowAsking(release: ReleaseRecord): void {
    if (!this.waitingOnOwner.has(release.id)) {
      this.waitingOnOwner.add(release.id)
      this.notices.notify(
        release,
        'pipelineDeliveryAsking',
        botOwnerNoticeText('pipelineDeliveryAskingBody', {})
      )
      this.moved()
    }
  }

  async ownerRollBack(deliveryId: string, by: string): Promise<void> {
    const release = this.store.latestRelease(deliveryId)
    if (!release || !(await this.scripts.canRollBack(release.config))) {
      throw new BotFailureError('pipelineDeliveryMoved')
    }
    this.store.startRollback(deliveryId, by)
    this.once(release.id, () => this.rollBack(release.id))
    this.moved()
  }

  private async rollBack(id: string): Promise<void> {
    const release = this.store.release(id)
    const delivery = this.store.delivery(release.deliveryId)
    try {
      const { status, summary } = await this.scripts.run(
        release.config.deploy,
        'rollback',
        { ...this.before.input(release, delivery), restore: release.deployed?.restore ?? null },
        PipelineStepOutput
      )
      if (isHostShuttingDown()) {
        return
      }
      if (status !== 'ok') {
        throw new Error(summary || status)
      }
      this.store.releaseRolledBack(id)
      this.notices.notify(release, 'pipelineRolledBack', release.verdict?.summary ?? summary)
    } catch (error) {
      if (isHostShuttingDown()) {
        return
      }
      this.store.releaseStuck(id, pipelineFailureOf(error, 'pipelineRollbackFailed'))
      this.notices.notifyStuck(id)
    }
    this.moved()
  }
}
