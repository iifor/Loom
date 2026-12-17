// Clears away previews once their release is decided; whatever can't be cleared is tried again later.
import type { PipelineReleaseScripts } from './pipeline-release-scripts'
import { PipelineStepOutput } from '../../shared/pipelines/pipeline-release-output'
import type { ReleaseRecord } from './pipeline-release-row'
import type { PipelineStore } from './pipeline-store'

const RETRY_MS = 10 * 60_000

export class PipelineReleasePreviews {
  private readonly nextTry = new Map<string, number>()

  constructor(
    private readonly store: PipelineStore,
    private readonly scripts: PipelineReleaseScripts,
    private readonly deps: {
      /** A script that is still making a preview would outlive its clearing away. */
      busy: (releaseId: string) => boolean
      stopLook: (releaseId: string) => Promise<void>
    }
  ) {}

  discardOver(now = Date.now()): void {
    for (const release of this.store.previewsToDiscard()) {
      if (!this.deps.busy(release.id) && (this.nextTry.get(release.id) ?? 0) <= now) {
        this.nextTry.set(release.id, now + RETRY_MS)
        void this.discard(release).catch((error: unknown) =>
          console.warn('[pipelines] a preview could not be cleared away', error)
        )
      }
    }
  }

  private async discard({ id, config, prepared }: ReleaseRecord): Promise<void> {
    await this.deps.stopLook(id)
    const { status, summary } = await this.scripts.run(
      config.deploy,
      'discard',
      { release: id, prepared: prepared?.prepared ?? null },
      PipelineStepOutput
    )
    if (status !== 'ok') {
      throw new Error(summary || status)
    }
    this.store.previewDiscarded(id)
    this.nextTry.delete(id)
  }
}
