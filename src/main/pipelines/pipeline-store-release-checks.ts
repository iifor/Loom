import type { PipelineDeliveryFailure } from '../../shared/pipelines/pipeline-delivery'
import type {
  PipelineCurrentOutput,
  PipelinePrepareOutput
} from '../../shared/pipelines/pipeline-release-output'
import type {
  PipelineReleaseRisk,
  PipelineReleaseVerdict
} from '../../shared/pipelines/pipeline-release'
import { releaseRow, type ReleaseRecord } from './pipeline-release-row'
import { PipelineReleaseRecordsStore, type ReleaseValues } from './pipeline-store-release-records'

export type ReleaseFound = {
  summary: string
  risks: readonly PipelineReleaseRisk[]
  live: PipelineCurrentOutput | null
  prepared: PipelinePrepareOutput | null
  digest: string
  deployHash: string
}

/** The next look starts over, in a chat of its own. */
export const NO_LOOK: ReleaseValues = {
  request_id: null,
  request_text: null,
  requested_at: null,
  look_since: null,
  nudges: 0
}

/** What is settled before a release is decided, and the looks an agent takes around it. */
export abstract class PipelineReleaseChecksStore extends PipelineReleaseRecordsStore {
  /** Noted before anything is started, so a crash can't leave a preview nobody clears away. */
  openPreview(id: string): boolean {
    return this.step(id, ['checking'], 'checking', { preview_open: 1 })
  }

  /** Everything but the look at the preview is settled. */
  releaseFound(id: string, found: ReleaseFound): boolean {
    return this.step(id, ['checking'], 'checking', {
      check_summary: found.summary,
      risks: JSON.stringify(found.risks),
      live: found.live && JSON.stringify(found.live),
      prepared: found.prepared && JSON.stringify(found.prepared),
      digest: found.digest,
      deploy_hash: found.deployHash
    })
  }

  releaseReady(id: string, before: PipelineReleaseVerdict | null): boolean {
    return this.step(id, ['checking'], 'ready', {
      ...NO_LOOK,
      before: before && JSON.stringify(before)
    })
  }

  releaseBlocked(id: string, failure: PipelineDeliveryFailure, now = Date.now()): boolean {
    return this.step(id, ['checking', 'ready'], 'blocked', {
      failure: JSON.stringify(failure),
      digest: null,
      ended_at: now
    })
  }

  /** Previews whose release is over, also of a pipeline deleted meanwhile. */
  previewsToDiscard(): ReleaseRecord[] {
    return this.db
      .prepare(
        `SELECT * FROM releases WHERE preview_open = 1 AND (
           status NOT IN ('checking','ready','releasing','verifying','rolling_back')
           OR pipeline_id IN (SELECT id FROM pipelines WHERE deleted_at IS NOT NULL))`
      )
      .all()
      .map(releaseRow)
  }

  previewDiscarded(id: string): void {
    this.db.prepare('UPDATE releases SET preview_open = 0 WHERE id = ?').run(id)
  }

  releaseAsked(
    id: string,
    sessionId: string,
    request: { id: string; text: string },
    now = Date.now()
  ): boolean {
    const { status, requestId, nudges, lookSince } = this.release(id)
    return (
      (status === 'checking' || status === 'verifying') &&
      this.step(id, [status], status, {
        session_id: sessionId,
        nudges: requestId === null ? 0 : nudges + 1,
        request_id: request.id,
        request_text: request.text,
        requested_at: now,
        look_since: lookSince ?? now
      })
    )
  }

  /** Before a failed check puts the old version back, someone else looks at it once more. */
  lookAgain(id: string, first: PipelineReleaseVerdict): boolean {
    return this.step(id, ['verifying'], 'verifying', {
      ...NO_LOOK,
      first_look: JSON.stringify(first)
    })
  }
}
