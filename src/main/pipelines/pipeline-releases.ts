// Puts results live, one at a time: checks the result, waits for the owner's yes, runs the script,
// looks at what is live, and puts the old version back when that look fails. Checks may run again
// after a restart; a step that changes what is live never does.
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  PipelineDeployOutput,
  PipelineStepOutput
} from '../../shared/pipelines/pipeline-release-output'
import type { PipelineReleaseVerdict } from '../../shared/pipelines/pipeline-release'
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import {
  botFailureNoticeText,
  botOwnerNoticeText,
  type BotOwnerNoticeCode
} from '../bots/bot-owner-notice-copy'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { isHostShuttingDown } from '../startup/quit/host-shutdown-state'
import { PipelineStageError } from './pipeline-collector'
import { isPipelineRefusal, pipelineFailureOf } from './pipeline-failure'
import { PipelineReleaseCheck } from './pipeline-release-check'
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

  constructor(
    private readonly runtime: LoomRuntimeService,
    private readonly store: PipelineStore,
    readonly scripts: PipelineReleaseScripts,
    private readonly moved: () => void
  ) {
    this.before = new PipelineReleaseCheck(runtime, store, scripts)
    this.after = new PipelineReleaseVerify(runtime, store, scripts)
  }

  asks(releaseId: string): boolean {
    return this.waitingOnOwner.has(releaseId)
  }

  /** Only the steps that change nothing live; those that do start from `deploy` and `rollBack`. */
  advanceAll(): void {
    for (const { id, status } of this.store.releasesIn('checking', 'verifying')) {
      this.once(id, () => (status === 'checking' ? this.check(id) : this.lookAtLive(id)))
    }
  }

  private once(id: string, step: () => Promise<void>): void {
    if (this.running.has(id)) {
      return
    }
    this.running.add(id)
    void step()
      .catch((error: unknown) => console.warn('[pipelines] a release could not move on', error))
      .finally(() => this.running.delete(id))
  }

  /** Tells the owner about each release that was cut off while it changed what is live. */
  reportInterrupted(): void {
    for (const release of this.store.interruptedReleases()) {
      this.notifyStuck(release.id)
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
      const found = await this.before.run(release, delivery)
      if (isHostShuttingDown()) {
        return
      }
      if ('fix' in found) {
        if (!this.sendBack(release, delivery, found.fix)) {
          throw new PipelineStageError({ code: 'pipelineReleaseRefused' }, found.fix)
        }
      } else if (this.store.releaseReady(id, found)) {
        this.notifyReady(release, found.risks.length > 0)
        this.moved()
      }
    } catch (error) {
      if (
        !isHostShuttingDown() &&
        this.store.releaseBlocked(id, pipelineFailureOf(error, 'pipelineReleaseNotChecked'))
      ) {
        this.notify(release, 'pipelineFailed', this.failureText(id))
        this.moved()
      }
    }
  }

  /** False once Loom itself has sent it back as often as the settings allow. */
  private sendBack(release: ReleaseRecord, delivery: DeliveryRecord, comment: string): boolean {
    const limit = delivery.config?.maxSendBacks ?? 0
    if (this.store.autoSendBacks(delivery.id) >= limit) {
      return false
    }
    if (this.store.release(release.id).status === 'checking') {
      this.store.requeueDelivery(delivery.id, comment, 'loom')
      this.moved()
    }
    return true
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
      this.store.releaseBlocked(release.id, {
        failure: { code: 'pipelineReleaseChanged' },
        detail: null
      })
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
        this.notify(release, 'pipelineReleased', said.summary)
      }
    } catch (error) {
      if (isHostShuttingDown()) {
        return
      }
      if (isPipelineRefusal(error)) {
        this.store.releaseFailed(id, pipelineFailureOf(error, 'pipelineReleaseNothingLive'))
        this.notify(release, 'pipelineFailed', this.failureText(id))
      } else {
        this.store.releaseStuck(id, pipelineFailureOf(error, 'pipelineReleaseUnknown'))
        this.notifyStuck(id)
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
        ...this.before.input(release, delivery),
        url: release.url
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
      this.notifyStuck(id)
      this.moved()
      await this.after.stop(id)
      return
    }
    await this.after.stop(id)
    if (verdict.outcome === 'passed') {
      if (this.store.releaseVerified(id, verdict)) {
        this.notify(release, 'pipelineReleased', verdict.summary)
      }
    } else if (verdict.outcome === 'unchecked') {
      const failure = { code: 'pipelineReleaseUnchecked' as const }
      this.store.releaseStuck(id, { failure, detail: verdict.summary || null }, verdict)
      this.notifyStuck(id)
    } else if (!(await this.scripts.canRollBack(release.config))) {
      const failure = { code: 'pipelineReleaseBroken' as const }
      this.store.releaseStuck(id, { failure, detail: verdict.summary }, verdict)
      this.notifyStuck(id)
    } else if (this.store.rollBackFailedCheck(id, verdict)) {
      this.moved()
      await this.rollBack(id)
    }
    this.moved()
  }

  private nowAsking(release: ReleaseRecord): void {
    if (!this.waitingOnOwner.has(release.id)) {
      this.waitingOnOwner.add(release.id)
      this.notify(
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
      this.notify(release, 'pipelineRolledBack', release.verdict?.summary ?? summary)
    } catch (error) {
      if (isHostShuttingDown()) {
        return
      }
      this.store.releaseStuck(id, pipelineFailureOf(error, 'pipelineRollbackFailed'))
      this.notifyStuck(id)
    }
    this.moved()
  }

  // ── Notices ──

  private notifyReady(release: ReleaseRecord, risky: boolean): void {
    const acceptance = this.store.attempts(release.deliveryId).at(-1)?.result?.acceptance ?? []
    this.notify(
      release,
      'pipelineDeliveryReady',
      botOwnerNoticeText(risky ? 'pipelineReleaseRisksBody' : 'pipelineDeliveryReadyBody', {
        passed: acceptance.filter((entry) => entry.outcome === 'passed').length,
        total: acceptance.length
      })
    )
  }

  private failureText(id: string): string {
    const { failure } = this.store.release(id)
    return failure ? botFailureNoticeText(failure.failure) : ''
  }

  private notifyStuck(id: string): void {
    this.notify(this.store.release(id), 'pipelineReleaseStuck', this.failureText(id))
  }

  private notify(
    { id, deliveryId, pipelineId }: ReleaseRecord,
    code: BotOwnerNoticeCode,
    body: string
  ) {
    const { title } = this.store.delivery(deliveryId)
    const pipeline = this.store.get(pipelineId).config.name
    runtimeBotOwnerNotice(this.runtime).notify({
      id: `pipeline-release:${id}:${code}`,
      title: botOwnerNoticeText(code, { pipeline, title }),
      body: body.slice(0, 500)
    })
  }
}
