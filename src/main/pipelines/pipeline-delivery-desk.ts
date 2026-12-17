// What the owner sees of the work on confirmed requirements, and what they decide about it.
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import type {
  PipelineDelivery,
  PipelineDeliveryFileContent
} from '../../shared/pipelines/pipeline-delivery'
import type {
  PipelineDeliveryDetail,
  PipelineSummary
} from '../../shared/pipelines/pipeline-records'
import type { PipelineRelease } from '../../shared/pipelines/pipeline-release'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import type { PipelineDeliveries } from './pipeline-deliveries'
import { currentDeliveryDigest, readDeliveryFile } from './pipeline-delivery-check'
import { deliverySessionAsks } from './pipeline-delivery-session'
import type { DeliveryRecord } from './pipeline-rows'
import type { PipelineReleases } from './pipeline-releases'
import type { PipelineStore } from './pipeline-store'

export class PipelineDeliveryDesk {
  constructor(
    private readonly runtime: LoomRuntimeService,
    private readonly store: PipelineStore,
    private readonly work: PipelineDeliveries,
    private readonly deps: {
      summary: (pipelineId: string) => PipelineSummary
      moved: () => void
      releases: PipelineReleases
    }
  ) {}

  shown(record: DeliveryRecord): PipelineDelivery {
    const {
      nextComment: _comment,
      config: _config,
      requestId: _request,
      requestText: _text,
      requestedAt: _at,
      nudges: _nudges,
      repairs: _repairs,
      ...delivery
    } = record
    return { ...delivery, waitsFor: record.status === 'queued' ? this.store.waitsFor(record) : [] }
  }

  async read(deliveryId: string): Promise<PipelineDeliveryDetail> {
    const delivery = this.store.delivery(deliveryId)
    const { sessionId, status } = delivery
    return {
      pipeline: this.deps.summary(delivery.pipelineId),
      delivery: this.shown(delivery),
      brief: this.store.briefAt(delivery.briefUid, delivery.briefVersion),
      attempts: this.store.attempts(deliveryId),
      release: await this.release(deliveryId),
      asking:
        status === 'working' && sessionId !== null
          ? await deliverySessionAsks(this.runtime, sessionId)
          : false
    }
  }

  private async release(deliveryId: string): Promise<PipelineRelease | null> {
    const found = this.store.latestRelease(deliveryId)
    if (!found) {
      return null
    }
    const { scripts } = this.deps.releases
    return {
      id: found.id,
      deliveryId,
      status: found.status,
      checkSummary: found.checkSummary,
      risks: found.risks,
      digest: found.digest,
      liveSummary: found.live?.summary ?? null,
      previewUrl: found.previewOpen ? (found.prepared?.url ?? null) : null,
      before: found.before,
      deploySummary: found.deploySummary,
      url: found.url,
      verdict: found.verdict,
      failure: found.failure,
      canRollBack: this.store.mayRollBack(found) && (await scripts.canRollBack(found.config)),
      sessionId: found.sessionId,
      asking:
        (found.status === 'verifying' || found.status === 'checking') &&
        this.deps.releases.asks(found.id),
      createdAt: found.createdAt,
      releasedAt: found.releasedAt,
      endedAt: found.endedAt
    }
  }

  async readFile(deliveryId: string, sha256: string): Promise<PipelineDeliveryFileContent> {
    const release = this.store.latestRelease(deliveryId)
    const file = this.store
      .attempts(deliveryId)
      .flatMap(({ result }) => (result ? [...result.files, ...result.evidence] : []))
      .concat(release?.before?.evidence ?? [], release?.verdict?.evidence ?? [])
      .findLast((entry) => entry.sha256 === sha256)
    return file ? readDeliveryFile(file) : { kind: 'other' }
  }

  async accept(deliveryId: string, digest: string, by: string): Promise<void> {
    const delivery = this.store.delivery(deliveryId)
    const result = this.store.attempts(deliveryId).at(-1)?.result
    if (result && (await currentDeliveryDigest(this.runtime, delivery, result)) !== digest) {
      throw new BotFailureError('pipelineDeliveryChanged')
    }
    this.store.acceptDelivery(deliveryId, digest, by)
    this.deps.moved()
  }

  async approveRelease(
    deliveryId: string,
    digest: string,
    risksAccepted: boolean,
    by: string
  ): Promise<void> {
    await this.deps.releases.approve(deliveryId, digest, risksAccepted, by)
  }

  rollBack(deliveryId: string, by: string): Promise<void> {
    return this.deps.releases.ownerRollBack(deliveryId, by)
  }

  keep(deliveryId: string, by: string): void {
    this.store.keepRelease(deliveryId, by)
    this.deps.moved()
  }

  /** The same result, under the settings as they are now. */
  checkAgain(deliveryId: string, by: string): void {
    const { release } = this.store.get(this.store.delivery(deliveryId).pipelineId).config
    if (!release) {
      throw new BotFailureError('pipelineReleaseOff')
    }
    this.store.checkReleaseAgain(deliveryId, release, by)
    this.deps.moved()
  }

  requeue(deliveryId: string, comment: string | null, by: string): void {
    this.store.requeueDelivery(deliveryId, comment, by)
    this.deps.moved()
  }

  async discuss(deliveryId: string, comment: string, by: string): Promise<void> {
    this.store.discussDelivery(deliveryId, comment, by)
    this.deps.moved()
    await this.work.stop(deliveryId, { chat: true })
  }

  async drop(deliveryId: string, by: string): Promise<void> {
    this.store.dropDelivery(deliveryId, by)
    this.deps.moved()
    await this.work.stop(deliveryId, { chat: true })
  }
}
