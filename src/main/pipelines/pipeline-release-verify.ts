// The look at what is live right after a release: by a script, or by an agent with ego lite or a skill.
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  parsePipelineCheckReport,
  PipelineStepOutput
} from '../../shared/pipelines/pipeline-release-output'
import type { PipelineReleaseVerdict } from '../../shared/pipelines/pipeline-release'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { readDeliveryFiles } from './pipeline-delivery-check'
import {
  readDeliverySession,
  sendDeliveryRequest,
  stopDeliverySession
} from './pipeline-delivery-session'
import {
  pipelineLiveCheckFix,
  pipelineLiveCheckNudge,
  pipelineLiveCheckPost
} from './pipeline-release-post'
import type { ReleaseRecord } from './pipeline-release-row'
import type { PipelineReleaseScripts } from './pipeline-release-scripts'
import type { DeliveryRecord } from './pipeline-rows'
import type { PipelineStore } from './pipeline-store'

const QUIET_FOR_MS = 60_000
const AT_MOST_MS = 30 * 60_000
const MAX_NUDGES = 3

const inconclusive = (summary: string): PipelineReleaseVerdict => ({
  outcome: 'unchecked',
  summary,
  checks: [],
  evidence: []
})

export class PipelineReleaseVerify {
  constructor(
    private readonly runtime: LoomRuntimeService,
    private readonly store: PipelineStore,
    private readonly scripts: PipelineReleaseScripts
  ) {}

  /** The verdict, `asking` while its chat waits for the owner, or null while it is still looking. */
  async look(
    release: ReleaseRecord,
    delivery: DeliveryRecord,
    input: Record<string, unknown>
  ): Promise<PipelineReleaseVerdict | 'asking' | null> {
    const { verify } = release.config
    if (verify?.kind === 'capability') {
      const { manifest } = await this.scripts.require(verify, 'verify', true)
      if (manifest.kind === 'script') {
        const { status, summary } = await this.scripts.run(
          verify,
          'verify',
          input,
          PipelineStepOutput
        )
        const outcome =
          status === 'ok' ? 'passed' : status === 'failed' ? 'failed' : ('unchecked' as const)
        return { ...inconclusive(summary), outcome }
      }
    }
    return this.askAgent(release, delivery)
  }

  private async askAgent(
    release: ReleaseRecord,
    delivery: DeliveryRecord
  ): Promise<PipelineReleaseVerdict | 'asking' | null> {
    const { workspace, folder } = delivery
    const { verify } = release.config
    if (!workspace || !folder || !verify) {
      return inconclusive('')
    }
    const scenario = this.store.get(release.pipelineId).config
    const evidence = join(folder, `release-${release.id.slice(0, 8)}`)
    const { sessionId, requestId, requestText, requestedAt } = release
    if (!sessionId || !requestId || !requestText || requestedAt === null) {
      await mkdir(evidence, { recursive: true })
      const { acceptance } = this.store.briefAt(delivery.briefUid, delivery.briefVersion).content
      const how =
        verify.kind === 'browser'
          ? verify
          : {
              kind: 'skill' as const,
              folder: (await this.scripts.require(verify, 'verify', true)).folder,
              params: verify.params
            }
      await this.ask(
        release,
        delivery,
        randomUUID(),
        pipelineLiveCheckPost({ scenario, how, acceptance, folder: evidence })
      )
      return null
    }
    const now = Date.now()
    if (now - (release.releasedAt ?? requestedAt) > AT_MOST_MS) {
      return inconclusive('')
    }
    const chat = await readDeliverySession(this.runtime, sessionId, requestedAt)
    if (chat.kind !== 'idle') {
      return chat.kind === 'asking' ? 'asking' : null
    }
    if (chat.turnEndedAt === null) {
      if (now - requestedAt > QUIET_FOR_MS) {
        await this.send(release, delivery, { sessionId, requestId, text: requestText })
      }
      return null
    }
    const parsed = parsePipelineCheckReport(chat.said)
    if (parsed?.ok) {
      const { report } = parsed
      return { ...report, evidence: await readDeliveryFiles(report.evidence, [evidence]) }
    }
    if (!parsed && now - chat.turnEndedAt < QUIET_FOR_MS) {
      return null
    }
    if (release.nudges >= MAX_NUDGES) {
      return inconclusive(chat.error ?? '')
    }
    await this.ask(
      release,
      delivery,
      sessionId,
      parsed ? pipelineLiveCheckFix(scenario, parsed.error) : pipelineLiveCheckNudge(scenario)
    )
    return null
  }

  private async ask(
    release: ReleaseRecord,
    delivery: DeliveryRecord,
    sessionId: string,
    text: string
  ): Promise<void> {
    const requestId = mintAgentSessionOperationId(Date.now())
    if (this.store.releaseAsked(release.id, sessionId, { id: requestId, text })) {
      await this.send(release, delivery, { sessionId, requestId, text })
    }
  }

  private async send(
    release: ReleaseRecord,
    delivery: DeliveryRecord,
    request: { sessionId: string; requestId: string; text: string }
  ): Promise<void> {
    if (delivery.workspace) {
      await sendDeliveryRequest(this.runtime, {
        deliveryId: release.id,
        workspaceKey: delivery.workspace.key,
        title: delivery.title,
        ...request
      })
    }
  }

  async stop(releaseId: string): Promise<void> {
    const { sessionId } = this.store.release(releaseId)
    if (sessionId) {
      await stopDeliverySession(this.runtime, sessionId, { chat: true })
    }
  }
}
