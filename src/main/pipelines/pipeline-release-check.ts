// What is settled before the owner is asked to release: the result is as it was checked, builds on
// what is live, has scripts that can run, and every change to stored data is listed.
import { createHash } from 'node:crypto'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { PipelineReleaseCheckOutput } from '../../shared/pipelines/pipeline-release-output'
import { findStoredDataChanges } from '../../shared/pipelines/pipeline-release-risks'
import type { PipelineReleaseRisk } from '../../shared/pipelines/pipeline-release'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { PipelineStageError } from './pipeline-collector'
import { currentDeliveryDigest } from './pipeline-delivery-check'
import { buildsOnLive, readChangeSince } from './pipeline-delivery-workspace'
import { pipelineBehindComment, pipelineRefusedComment } from './pipeline-release-post'
import type { ReleaseRecord } from './pipeline-release-row'
import type { PipelineReleaseScripts } from './pipeline-release-scripts'
import type { DeliveryRecord } from './pipeline-rows'
import type { PipelineStore } from './pipeline-store'

export type ReleaseCheckFound =
  /** What the work has to fix first. */
  | { fix: string }
  | { summary: string; risks: PipelineReleaseRisk[]; digest: string; deployHash: string }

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
      /** The commit live now, so a script can tell what is new; null when no release knows. */
      live: release.projectId ? (this.store.liveRelease(release.projectId)?.commit ?? null) : null,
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
    const live = await this.missingFromResult(release, delivery)
    if (live) {
      return { fix: pipelineBehindComment(scenario, live) }
    }
    const { config } = release
    const deploy = await this.scripts.require(config.deploy, 'deploy', true)
    await this.scripts.credentials(deploy)
    if (config.verify?.kind === 'capability') {
      await this.scripts.require(config.verify, 'verify', true)
    }
    const said = config.check
      ? await this.scripts.run(
          config.check,
          'check',
          this.input(release, delivery),
          PipelineReleaseCheckOutput
        )
      : null
    if (said?.status === 'failed') {
      return { fix: pipelineRefusedComment(scenario, said.summary) }
    }
    if (said?.status === 'needs_owner') {
      throw new PipelineStageError({ code: 'pipelineReleaseRefused' }, said.summary)
    }
    const risks: PipelineReleaseRisk[] = (said?.risks ?? []).map((risk) => ({
      from: 'script',
      ...risk
    }))
    const found = await this.storedDataChanges(release, delivery)
    if (found.length > 0) {
      risks.push({ from: 'loom', found })
    }
    const digest = createHash('sha256')
      .update(JSON.stringify([result.digest, config, deploy.hash, risks]))
      .digest('hex')
    return { summary: said?.summary ?? '', risks, digest, deployHash: deploy.hash }
  }

  /** The commit that is live but not part of this result, if any: releasing would undo it. */
  private async missingFromResult(
    { projectId, commit }: ReleaseRecord,
    { workspace }: DeliveryRecord
  ): Promise<string | null> {
    const live = projectId && this.store.liveRelease(projectId)?.commit
    if (!projectId || !workspace || !commit || !live) {
      return null
    }
    const builds = await buildsOnLive(this.runtime, { projectId, workspace }, live, commit)
    return builds === false ? live : null
  }

  private async storedDataChanges(
    { projectId, commit }: ReleaseRecord,
    { workspace }: DeliveryRecord
  ): Promise<string[]> {
    if (!projectId || !workspace?.base || !commit) {
      return []
    }
    const where = { projectId, workspace }
    const live = this.store.liveRelease(projectId)?.commit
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
    return (
      result !== null &&
      result !== undefined &&
      (await currentDeliveryDigest(this.runtime, delivery, result)) === result.digest &&
      deploy.hash === release.deployHash &&
      JSON.stringify(config.release) === JSON.stringify(release.config) &&
      (await this.missingFromResult(release, delivery)) === null
    )
  }
}
