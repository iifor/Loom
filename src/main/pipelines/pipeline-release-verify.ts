// The looks around a release, by a script or by an agent with ego lite or a skill: the preview next
// to what is live, then what went live, and that once more before a failure counts.
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  parsePipelineCheckReport,
  PipelineStepOutput
} from '../../shared/pipelines/pipeline-release-output'
import type {
  PipelineCheckOutcome,
  PipelineReleaseVerdict
} from '../../shared/pipelines/pipeline-release'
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
  pipelineReleaseLookPost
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

/** Which look this is, and the checks it has to answer so the looks can be compared. */
function lookOf({ status, before, firstLook }: ReleaseRecord): {
  look: 'preview' | 'live' | 'again'
  listed: string[] | null
} {
  if (status === 'checking') {
    return { look: 'preview', listed: null }
  }
  if (firstLook) {
    const open = firstLook.checks.filter(({ outcome }) => outcome !== 'passed')
    return { look: 'again', listed: open.map(({ text }) => text) }
  }
  return {
    look: 'live',
    listed: before?.checks.length ? before.checks.map(({ text }) => text) : null
  }
}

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
        return this.runScript(release, manifest.name, input)
      }
    }
    return this.askAgent(release, delivery)
  }

  private async runScript(
    release: ReleaseRecord,
    name: string,
    input: Record<string, unknown>
  ): Promise<PipelineReleaseVerdict> {
    const { verify } = release.config
    if (verify?.kind !== 'capability') {
      return inconclusive('')
    }
    const at = async (url: string | null) => {
      const said = await this.scripts.run(verify, 'verify', { ...input, url }, PipelineStepOutput)
      const outcome: PipelineCheckOutcome =
        said.status === 'ok' ? 'passed' : said.status === 'failed' ? 'failed' : 'unchecked'
      return { outcome, note: said.summary }
    }
    if (release.status !== 'checking') {
      const { outcome, note } = await at(release.url)
      return { ...inconclusive(note), outcome, checks: [{ text: name, outcome, note }] }
    }
    const before = release.live?.url ? (await at(release.live.url)).outcome : 'unchecked'
    const { outcome, note } = await at(release.prepared?.url ?? null)
    return { ...inconclusive(note), outcome, checks: [{ text: name, outcome, note, before }] }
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
    const { look, listed } = lookOf(release)
    const evidence = join(folder, `release-${release.id.slice(0, 8)}-${look}`)
    const { sessionId, requestId, requestText, requestedAt, lookSince } = release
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
        pipelineReleaseLookPost({
          scenario,
          how,
          acceptance,
          folder: evidence,
          previewUrl: look === 'preview' ? (release.prepared?.url ?? null) : null,
          listed,
          again: look === 'again'
        })
      )
      return null
    }
    const now = Date.now()
    if (now - (lookSince ?? requestedAt) > AT_MOST_MS) {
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
    const parsed = parsePipelineCheckReport(chat.said, { compares: look === 'preview', listed })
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
