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
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import type { PipelineDeliveries } from './pipeline-deliveries'
import { currentDeliveryDigest, readDeliveryFile } from './pipeline-delivery-check'
import { deliverySessionAsks } from './pipeline-delivery-session'
import type { DeliveryRecord } from './pipeline-rows'
import type { PipelineStore } from './pipeline-store'

export class PipelineDeliveryDesk {
  constructor(
    private readonly runtime: LoomRuntimeService,
    private readonly store: PipelineStore,
    private readonly work: PipelineDeliveries,
    private readonly deps: { summary: (pipelineId: string) => PipelineSummary; moved: () => void }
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
      asking:
        status === 'working' && sessionId !== null
          ? await deliverySessionAsks(this.runtime, sessionId)
          : false
    }
  }

  async readFile(deliveryId: string, sha256: string): Promise<PipelineDeliveryFileContent> {
    const file = this.store
      .attempts(deliveryId)
      .flatMap(({ result }) => (result ? [...result.files, ...result.evidence] : []))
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
