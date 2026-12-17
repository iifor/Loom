// What the owner hears about a release while they are elsewhere.
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import {
  botFailureNoticeText,
  botOwnerNoticeText,
  type BotOwnerNoticeCode
} from '../bots/bot-owner-notice-copy'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import type { ReleaseRecord } from './pipeline-release-row'
import type { PipelineStore } from './pipeline-store'

export class PipelineReleaseNotices {
  constructor(
    private readonly runtime: LoomRuntimeService,
    private readonly store: PipelineStore
  ) {}

  notifyReady(release: ReleaseRecord): void {
    const acceptance = this.store.attempts(release.deliveryId).at(-1)?.result?.acceptance ?? []
    this.notify(
      release,
      'pipelineDeliveryReady',
      botOwnerNoticeText(
        release.risks.length > 0 ? 'pipelineReleaseRisksBody' : 'pipelineDeliveryReadyBody',
        {
          passed: acceptance.filter((entry) => entry.outcome === 'passed').length,
          total: acceptance.length
        }
      )
    )
  }

  failureText(id: string): string {
    const { failure } = this.store.release(id)
    return failure ? botFailureNoticeText(failure.failure) : ''
  }

  notifyStuck(id: string): void {
    this.notify(this.store.release(id), 'pipelineReleaseStuck', this.failureText(id))
  }

  notify({ id, deliveryId, pipelineId }: ReleaseRecord, code: BotOwnerNoticeCode, body: string) {
    const { title } = this.store.delivery(deliveryId)
    const pipeline = this.store.get(pipelineId).config.name
    runtimeBotOwnerNotice(this.runtime).notify({
      id: `pipeline-release:${id}:${code}`,
      title: botOwnerNoticeText(code, { pipeline, title }),
      body: body.slice(0, 500)
    })
  }
}
