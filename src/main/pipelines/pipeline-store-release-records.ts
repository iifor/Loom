import { randomUUID } from 'node:crypto'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import type {
  PipelineReleaseConfig,
  PipelineReleaseStatus
} from '../../shared/pipelines/pipeline-release'
import { releaseRow, type ReleaseRecord } from './pipeline-release-row'
import { PipelineDeliveryDecisionsStore } from './pipeline-store-delivery-decisions'

export type ReleaseValues = Record<string, string | number | null>

/** Reading releases, beginning their checks, and the one way a release moves from step to step. */
export abstract class PipelineReleaseRecordsStore extends PipelineDeliveryDecisionsStore {
  release(id: string): ReleaseRecord {
    const row = this.db.prepare('SELECT * FROM releases WHERE id = ?').get(id)
    if (!row) {
      throw new BotFailureError('pipelineDeliveryGone')
    }
    return releaseRow(row)
  }

  /** Of the delivery's latest result; an earlier result's release no longer counts. */
  latestRelease(deliveryId: string): ReleaseRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM releases WHERE delivery_id = ? AND status <> 'canceled'
         AND attempt = (SELECT attempt FROM deliveries WHERE id = ?) ORDER BY rowid DESC LIMIT 1`
      )
      .get(deliveryId, deliveryId)
    return row ? releaseRow(row) : null
  }

  releasesIn(...statuses: PipelineReleaseStatus[]): ReleaseRecord[] {
    return this.db
      .prepare(
        `SELECT * FROM releases WHERE status IN (${statuses.map(() => '?').join(',')})
         AND pipeline_id IN (SELECT id FROM pipelines WHERE deleted_at IS NULL)`
      )
      .all(...statuses)
      .map(releaseRow)
  }

  /** What is live in a project now, as far as releases know. */
  liveRelease(projectId: string): ReleaseRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM releases WHERE project_id = ? AND status = 'released'
         ORDER BY released_at DESC, rowid DESC LIMIT 1`
      )
      .get(projectId)
    return row ? releaseRow(row) : null
  }

  /** Begins the checks for every finished result that has none yet. */
  startReleaseChecks(
    pipelineId: string,
    config: PipelineReleaseConfig | null,
    now = Date.now()
  ): void {
    const waiting = config
      ? this.deliveries(pipelineId).filter(
          ({ id, status }) => status === 'confirming' && !this.latestRelease(id)
        )
      : []
    if (!config || waiting.length === 0) {
      return
    }
    this.transaction(() => {
      for (const { id } of waiting) {
        this.insertCheck(id, config, now)
      }
    })
  }

  protected insertCheck(deliveryId: string, config: PipelineReleaseConfig, now: number): void {
    const delivery = this.delivery(deliveryId)
    const place = delivery.config?.place
    this.db
      .prepare(
        `INSERT INTO releases (id, pipeline_id, delivery_id, attempt, status, config, project_id,
           commit_id, created_at) VALUES (?, ?, ?, ?, 'checking', ?, ?, ?, ?)`
      )
      .run(
        randomUUID(),
        delivery.pipelineId,
        deliveryId,
        delivery.attempt,
        JSON.stringify(config),
        place?.kind === 'project' ? place.projectId : null,
        this.attempts(deliveryId).at(-1)?.result?.code?.commit ?? null,
        now
      )
  }

  /** One step of a release; false, changing nothing, when it already left `from`. */
  protected step(
    id: string,
    from: readonly PipelineReleaseStatus[],
    to: PipelineReleaseStatus,
    values: ReleaseValues = {},
    also: (release: ReleaseRecord) => void = () => {}
  ): boolean {
    return this.transaction(() => {
      const release = this.release(id)
      if (!from.includes(release.status)) {
        return false
      }
      const columns = Object.keys(values)
      this.db
        .prepare(
          `UPDATE releases SET ${['status', ...columns].map((name) => `${name} = ?`).join(', ')}
           WHERE id = ?`
        )
        .run(to, ...columns.map((name) => values[name]), id)
      also(release)
      return true
    })
  }

  /** How often Loom itself sent this work back since its owner last decided on it. */
  autoSendBacks(deliveryId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS times FROM delivery_decisions WHERE delivery_id = ? AND decided_by = 'loom'
         AND id > COALESCE((SELECT MAX(id) FROM delivery_decisions
           WHERE delivery_id = ? AND decided_by <> 'loom'), 0)`
      )
      .get(deliveryId, deliveryId)
    return Number(row?.times ?? 0)
  }
}
