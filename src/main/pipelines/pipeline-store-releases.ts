import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import type { PipelineDeliveryFailure } from '../../shared/pipelines/pipeline-delivery'
import type { PipelineDeployOutput } from '../../shared/pipelines/pipeline-release-output'
import type {
  PipelineReleaseConfig,
  PipelineReleaseRisk,
  PipelineReleaseStatus,
  PipelineReleaseVerdict
} from '../../shared/pipelines/pipeline-release'
import type { ReleaseRecord } from './pipeline-release-row'
import { PipelineReleaseRecordsStore, type ReleaseValues } from './pipeline-store-release-records'

type Decision = 'release' | 'rollback' | 'keep' | 'again'

/** Putting results live. A step that changes what is live starts only from the owner's decision or a
 *  failed check, and is never started again by a restart. */
export abstract class PipelineReleasesStore extends PipelineReleaseRecordsStore {
  releaseReady(
    id: string,
    found: {
      summary: string
      risks: readonly PipelineReleaseRisk[]
      digest: string
      deployHash: string
    }
  ): boolean {
    return this.step(id, ['checking'], 'ready', {
      check_summary: found.summary,
      risks: JSON.stringify(found.risks),
      digest: found.digest,
      deploy_hash: found.deployHash
    })
  }

  releaseBlocked(id: string, failure: PipelineDeliveryFailure, now = Date.now()): boolean {
    return this.step(id, ['checking', 'ready'], 'blocked', {
      failure: JSON.stringify(failure),
      digest: null,
      ended_at: now
    })
  }

  private decideRelease(
    release: ReleaseRecord,
    decision: Decision,
    by: string,
    now: number,
    digest: string | null = null
  ): void {
    this.db
      .prepare(
        `INSERT INTO release_decisions (release_id, decision, digest, risks, decided_by, decided_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(release.id, decision, digest, JSON.stringify(release.risks), by, now)
  }

  /** The owner's yes to exactly what `digest` names, and to every risk listed with it. */
  approveRelease(
    deliveryId: string,
    digest: string,
    risksAccepted: boolean,
    by: string,
    now = Date.now()
  ): ReleaseRecord {
    return this.transaction(() => {
      const release = this.latestRelease(deliveryId)
      if (release?.status !== 'ready' || this.delivery(deliveryId).status !== 'confirming') {
        throw new BotFailureError('pipelineDeliveryMoved')
      }
      if (release.digest !== digest) {
        throw new BotFailureError('pipelineReleaseChanged')
      }
      if (release.risks.length > 0 && !risksAccepted) {
        throw new BotFailureError('pipelineReleaseRisks')
      }
      this.requireNothingChanging(release)
      this.decideRelease(release, 'release', by, now, digest)
      this.move(deliveryId, 'accepted', now)
      this.db.prepare("UPDATE releases SET status = 'releasing' WHERE id = ?").run(release.id)
      return this.release(release.id)
    })
  }

  /** One change at a time for what is live, also when two pipelines release the same project. */
  private requireNothingChanging({ pipelineId, projectId }: ReleaseRecord): void {
    const changing = this.db
      .prepare(
        `SELECT 1 FROM releases WHERE (pipeline_id = ? OR project_id = ?)
         AND status IN ('releasing','verifying','rolling_back')`
      )
      .get(pipelineId, projectId)
    if (changing) {
      throw new BotFailureError('pipelineReleaseBusy')
    }
  }

  releaseDeployed(
    id: string,
    deployed: PipelineDeployOutput,
    verifies: boolean,
    now = Date.now()
  ): boolean {
    return this.step(id, ['releasing'], verifies ? 'verifying' : 'released', {
      deployed: JSON.stringify(deployed),
      released_at: now,
      ended_at: verifies ? null : now
    })
  }

  releaseVerified(id: string, verdict: PipelineReleaseVerdict, now = Date.now()): boolean {
    return this.step(id, ['verifying'], 'released', {
      verdict: JSON.stringify(verdict),
      ended_at: now
    })
  }

  /** The script promises nothing went live, so its result is the owner's to decide on again. */
  releaseFailed(id: string, failure: PipelineDeliveryFailure, now = Date.now()): boolean {
    return this.endBadly(id, ['releasing'], 'failed', failure, null, now)
  }

  releaseStuck(
    id: string,
    failure: PipelineDeliveryFailure,
    verdict: PipelineReleaseVerdict | null = null,
    now = Date.now()
  ): boolean {
    return this.endBadly(
      id,
      ['releasing', 'verifying', 'rolling_back'],
      'stuck',
      failure,
      verdict,
      now
    )
  }

  private endBadly(
    id: string,
    from: readonly PipelineReleaseStatus[],
    to: 'failed' | 'stuck',
    failure: PipelineDeliveryFailure,
    verdict: PipelineReleaseVerdict | null,
    now: number
  ): boolean {
    const values: ReleaseValues = {
      failure: JSON.stringify(failure),
      ended_at: now,
      ...(verdict ? { verdict: JSON.stringify(verdict) } : {})
    }
    return this.step(id, from, to, values, ({ deliveryId }) => this.move(deliveryId, 'failed', now))
  }

  /** After a failed check, with what it found. */
  rollBackFailedCheck(id: string, verdict: PipelineReleaseVerdict): boolean {
    return this.step(id, ['verifying'], 'rolling_back', { verdict: JSON.stringify(verdict) })
  }

  /** The owner's own choice. Only what is live now can be put back, or a later release would go too. */
  startRollback(deliveryId: string, by: string, now = Date.now()): ReleaseRecord {
    return this.transaction(() => {
      const release = this.latestRelease(deliveryId)
      const { status } = this.delivery(deliveryId)
      if (
        !release ||
        !this.mayRollBack(release) ||
        (status !== 'accepted' && status !== 'failed')
      ) {
        throw new BotFailureError('pipelineDeliveryMoved')
      }
      this.requireNothingChanging(release)
      this.decideRelease(release, 'rollback', by, now)
      this.move(deliveryId, 'accepted', now)
      this.db
        .prepare("UPDATE releases SET status = 'rolling_back', ended_at = NULL WHERE id = ?")
        .run(release.id)
      return this.release(release.id)
    })
  }

  mayRollBack(release: ReleaseRecord): boolean {
    if (release.status !== 'stuck' && release.status !== 'released') {
      return false
    }
    const newer = this.db
      .prepare(
        `SELECT 1 FROM releases JOIN release_decisions d ON d.release_id = releases.id
         WHERE d.decision = 'release' AND (pipeline_id = ? OR project_id = ?)
           AND status IN ('releasing','verifying','released','rolling_back','stuck')
           AND d.id > (SELECT MAX(id) FROM release_decisions
             WHERE release_id = ? AND decision = 'release')`
      )
      .get(release.pipelineId, release.projectId, release.id)
    return !newer
  }

  releaseRolledBack(id: string, now = Date.now()): boolean {
    return this.step(id, ['rolling_back'], 'rolled_back', { ended_at: now }, ({ deliveryId }) =>
      this.move(deliveryId, 'failed', now)
    )
  }

  /** The owner looked, and what is live is fine. */
  keepRelease(deliveryId: string, by: string, now = Date.now()): void {
    this.transaction(() => {
      const release = this.latestRelease(deliveryId)
      if (release?.status !== 'stuck' || this.delivery(deliveryId).status !== 'failed') {
        throw new BotFailureError('pipelineDeliveryMoved')
      }
      this.decideRelease(release, 'keep', by, now)
      this.db
        .prepare(
          `UPDATE releases SET status = 'released', failure = NULL, ended_at = ?,
           released_at = COALESCE(released_at, ?) WHERE id = ?`
        )
        .run(now, now, release.id)
      this.move(deliveryId, 'accepted', now)
    })
  }

  /** Checks the same result again; releasing it still needs a new yes. */
  checkReleaseAgain(
    deliveryId: string,
    config: PipelineReleaseConfig,
    by: string,
    now = Date.now()
  ): void {
    this.transaction(() => {
      const release = this.latestRelease(deliveryId)
      const { status } = this.delivery(deliveryId)
      const ended =
        release !== null && ['blocked', 'failed', 'rolled_back', 'stuck'].includes(release.status)
      if (!ended || (status !== 'confirming' && status !== 'failed')) {
        throw new BotFailureError('pipelineDeliveryMoved')
      }
      this.decideRelease(release, 'again', by, now)
      this.move(deliveryId, 'confirming', now)
      this.insertCheck(deliveryId, config, now)
    })
  }

  releaseAsked(
    id: string,
    sessionId: string,
    request: { id: string; text: string },
    now = Date.now()
  ): boolean {
    return this.step(id, ['verifying'], 'verifying', {
      session_id: sessionId,
      nudges: this.release(id).requestId === null ? 0 : this.release(id).nudges + 1,
      request_id: request.id,
      request_text: request.text,
      requested_at: now
    })
  }

  /** Loom closed while something live was changing: how far it got is unknown, so nothing is rerun. */
  interruptedReleases(): ReleaseRecord[] {
    return this.releasesIn('releasing', 'rolling_back').filter(({ id }) =>
      this.releaseStuck(id, { failure: { code: 'pipelineReleaseInterrupted' }, detail: null })
    )
  }
}
