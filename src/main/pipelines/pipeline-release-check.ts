// What is settled before the owner is asked to release: the result is as it was checked, builds on
// what is live, has scripts that can run, and every change to stored data is listed.
import { createHash } from 'node:crypto'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  PipelinePrepareOutput,
  PipelineReleaseCheckOutput,
  type PipelineCurrentOutput
} from '../../shared/pipelines/pipeline-release-output'
import type { PipelineConfig } from '../../shared/pipelines/pipeline-records'
import { findStoredDataChanges } from '../../shared/pipelines/pipeline-release-risks'
import type { PipelineReleaseRisk } from '../../shared/pipelines/pipeline-release'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { PipelineStageError } from './pipeline-collector'
import { currentDeliveryDigest } from './pipeline-delivery-check'
import { buildsOnLive, readChangeSince } from './pipeline-delivery-workspace'
import { pipelineBehindComment, pipelineRefusedComment } from './pipeline-release-post'
import { liveCommit, liveRisks, readLive } from './pipeline-release-live'
import type { ReleaseRecord } from './pipeline-release-row'
import type { PipelineReleaseScripts } from './pipeline-release-scripts'
import type { DeliveryRecord } from './pipeline-rows'
import type { PipelineStore } from './pipeline-store'
import type { ReleaseFound } from './pipeline-store-release-checks'

/** `fix` is what the work has to put right first. */
export type ReleaseCheckFound = { fix: string } | ReleaseFound

export class PipelineReleaseCheck {
  constructor(
    private readonly runtime: LoomRuntimeService,
    private readonly store: PipelineStore,
    private readonly scripts: PipelineReleaseScripts
  ) {}

  /** What every release script is told. */
  input(release: ReleaseRecord, delivery: DeliveryRecord): Record<string, unknown> {
    const result = this.store.attempts(delivery.id).at(-1)?.result
    return {
      pipeline: { id: release.pipelineId, name: this.store.get(release.pipelineId).config.name },
      requirement: {
        number: delivery.briefNumber,
        version: delivery.briefVersion,
        title: delivery.title
      },
      release: release.id,
      workspace: delivery.workspace?.path ?? null,
      folder: delivery.folder,
      code: result?.code ?? null,
      /** The commit live now, so a script can tell what is new; null when nobody knows. */
      live: liveCommit(this.store, release, release.live),
      /** What `current` last called it, so a script can tell that someone else released. */
      liveVersion: release.live?.version ?? null,
      prepared: release.prepared?.prepared ?? null,
      files: result?.files ?? []
    }
  }

  async run(release: ReleaseRecord, delivery: DeliveryRecord): Promise<ReleaseCheckFound> {
    const scenario = this.store.get(release.pipelineId).config
    const result = this.store.attempts(delivery.id).at(-1)?.result
    if (
      !result ||
      (await currentDeliveryDigest(this.runtime, delivery, result)) !== result.digest
    ) {
      throw new BotFailureError('pipelineDeliveryChanged')
    }
    const { config } = release
    const deploy = await this.scripts.require(config.deploy, 'deploy', true)
    await this.scripts.credentials(deploy)
    if (config.verify?.kind === 'capability') {
      await this.scripts.require(config.verify, 'verify', true)
    }
    const live = await readLive(this.scripts, release)
    const undone = await this.missingFromResult(release, delivery, live)
    if (undone) {
      return { fix: pipelineBehindComment(scenario, undone) }
    }
    const input = this.input({ ...release, live }, delivery)
    const said = config.check
      ? await this.scripts.run(config.check, 'check', input, PipelineReleaseCheckOutput)
      : null
    const refused = this.refusal(scenario, said)
    if (refused) {
      return refused
    }
    const risks: PipelineReleaseRisk[] = [
      ...(await liveRisks(this.runtime, this.store, release, delivery, live)),
      ...(said?.risks ?? []).map((risk) => ({ from: 'script' as const, ...risk }))
    ]
    const found = await this.storedDataChanges(release, delivery, live)
    if (found.length > 0) {
      risks.push({ from: 'loom', found })
    }
    let prepared: PipelinePrepareOutput | null = null
    if (deploy.manifest.prepare && this.store.openPreview(release.id)) {
      prepared = await this.scripts.run(config.deploy, 'prepare', input, PipelinePrepareOutput)
      const unfit = this.refusal(scenario, prepared)
      if (unfit) {
        return unfit
      }
    }
    const digest = createHash('sha256')
      .update(JSON.stringify([result.digest, config, deploy.hash, risks, live, prepared]))
      .digest('hex')
    const summary = [said?.summary, prepared?.summary].filter(Boolean).join('\n')
    return { summary, risks, live, prepared, digest, deployHash: deploy.hash }
  }

  private refusal(
    scenario: PipelineConfig,
    said: { status: 'ok' | 'failed' | 'needs_owner'; summary: string } | null
  ): { fix: string } | null {
    if (said?.status === 'needs_owner') {
      throw new PipelineStageError({ code: 'pipelineReleaseRefused' }, said.summary)
    }
    return said?.status === 'failed'
      ? { fix: pipelineRefusedComment(scenario, said.summary) }
      : null
  }

  /** The commit that is live but not part of this result, if any: releasing would undo it. */
  private async missingFromResult(
    release: ReleaseRecord,
    { workspace }: DeliveryRecord,
    current: PipelineCurrentOutput | null
  ): Promise<string | null> {
    const { projectId, commit } = release
    const live = liveCommit(this.store, release, current)
    if (!projectId || !workspace || !commit || !live) {
      return null
    }
    const builds = await buildsOnLive(this.runtime, { projectId, workspace }, live, commit)
    return builds === false ? live : null
  }

  private async storedDataChanges(
    release: ReleaseRecord,
    { workspace }: DeliveryRecord,
    current: PipelineCurrentOutput | null
  ): Promise<string[]> {
    const { projectId, commit } = release
    if (!projectId || !workspace?.base || !commit) {
      return []
    }
    const where = { projectId, workspace }
    const live = liveCommit(this.store, release, current)
    const known = live && (await buildsOnLive(this.runtime, where, live, commit))
    const from = live && known ? live : workspace.base
    return findStoredDataChanges(await readChangeSince(this.runtime, where, from, commit))
  }

  /** Whether what the owner was shown is still exactly what would go live. */
  async stillTheSame(release: ReleaseRecord): Promise<boolean> {
    const delivery = this.store.delivery(release.deliveryId)
    const result = this.store.attempts(release.deliveryId).at(-1)?.result
    const { config } = this.store.get(release.pipelineId)
    const deploy = await this.scripts.require(release.config.deploy, 'deploy', true)
    const live = await readLive(this.scripts, release)
    return (
      live?.version === release.live?.version &&
      result !== null &&
      result !== undefined &&
      (await currentDeliveryDigest(this.runtime, delivery, result)) === result.digest &&
      deploy.hash === release.deployHash &&
      JSON.stringify(config.release) === JSON.stringify(release.config) &&
      (await this.missingFromResult(release, delivery, live)) === null
    )
  }
}
