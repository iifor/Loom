import { randomUUID } from 'node:crypto'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { PIPELINE_BRIEF_PRIORITIES } from '../../shared/pipelines/pipeline-brief'
import type {
  PipelineDelivery,
  PipelineDeliveryAttempt,
  PipelineDeliveryConfig,
  PipelineDeliveryFailure,
  PipelineDeliveryResult,
  PipelineDeliveryWorkspace
} from '../../shared/pipelines/pipeline-delivery'
import { deliveryAttemptRow, deliveryRow, type DeliveryRecord } from './pipeline-rows'
import { PipelineBriefsStore } from './pipeline-store-briefs'

/** Where putting a delivery's latest result live stands. */
const RELEASE_STATUS = `(SELECT status FROM releases WHERE delivery_id = deliveries.id
  AND attempt = deliveries.attempt AND status <> 'canceled' ORDER BY rowid DESC LIMIT 1)`

const DELIVERY_SELECT = `SELECT deliveries.*, ${RELEASE_STATUS} AS release_status,
  briefs.number AS brief_number, v.content FROM deliveries
  JOIN briefs ON briefs.uid = deliveries.brief_uid
  JOIN brief_versions v ON v.uid = deliveries.brief_uid AND v.version = deliveries.brief_version`

/** Running work is looked at far more often than this. */
const AWAY_AFTER_MS = 5 * 60_000

/** Carrying out confirmed briefs: one at a time per pipeline, each for one locked version. */
export abstract class PipelineDeliveriesStore extends PipelineBriefsStore {
  protected enqueueDeliveries(
    pipelineId: string,
    chosen: readonly { uid: string; version: number }[],
    now: number
  ): void {
    if (!this.get(pipelineId).config.delivery) {
      return
    }
    for (const { uid, version } of chosen) {
      this.db
        .prepare(
          `INSERT INTO deliveries (id, pipeline_id, brief_uid, brief_version, status, created_at)
           VALUES (?, ?, ?, ?, 'queued', ?)`
        )
        .run(randomUUID(), pipelineId, uid, version, now)
    }
  }

  delivery(id: string): DeliveryRecord {
    const row = this.db.prepare(`${DELIVERY_SELECT} WHERE deliveries.id = ?`).get(id)
    if (!row) {
      throw new BotFailureError('pipelineDeliveryGone')
    }
    return deliveryRow(row)
  }

  deliveries(pipelineId: string): DeliveryRecord[] {
    return this.db
      .prepare(`${DELIVERY_SELECT} WHERE deliveries.pipeline_id = ? ORDER BY deliveries.rowid DESC`)
      .all(pipelineId)
      .map(deliveryRow)
  }

  workingDeliveries(): DeliveryRecord[] {
    return this.db
      .prepare(
        `${DELIVERY_SELECT} WHERE deliveries.status = 'working'
         AND deliveries.pipeline_id IN (SELECT id FROM pipelines WHERE deleted_at IS NULL)`
      )
      .all()
      .map(deliveryRow)
  }

  attempts(deliveryId: string): PipelineDeliveryAttempt[] {
    return this.db
      .prepare('SELECT * FROM delivery_attempts WHERE delivery_id = ? ORDER BY number')
      .all(deliveryId)
      .map(deliveryAttemptRow)
  }

  /** Titles of the briefs this one must follow that are not accepted yet. One closed, or confirmed
   *  before Loom carried requirements out, holds nothing up. */
  waitsFor({
    briefUid,
    briefVersion
  }: Pick<DeliveryRecord, 'briefUid' | 'briefVersion'>): string[] {
    return this.briefAt(briefUid, briefVersion).dependsOn.flatMap((uid) => {
      const row = this.db
        .prepare(
          `SELECT briefs.status, v.content, (SELECT CASE WHEN ${RELEASE_STATUS}
               IN ('releasing','verifying','rolling_back') THEN 'working' ELSE status END
             FROM deliveries WHERE brief_uid = briefs.uid ORDER BY brief_version DESC LIMIT 1) AS delivery
           FROM briefs JOIN brief_versions v ON v.uid = briefs.uid AND v.version = briefs.version
           WHERE briefs.uid = ?`
        )
        .get(uid)
      const over =
        !row ||
        row.status === 'dropped' ||
        row.delivery === 'accepted' ||
        (row.status === 'confirmed' && row.delivery === null)
      return over ? [] : [String(JSON.parse(String(row.content)).title)]
    })
  }

  /** Takes the next one off the queue: work put back first, then by priority. */
  startNextDelivery(
    pipelineId: string,
    config: PipelineDeliveryConfig | null,
    now = Date.now()
  ): DeliveryRecord | null {
    const queued = this.db
      .prepare("SELECT 1 FROM deliveries WHERE pipeline_id = ? AND status = 'queued'")
      .get(pipelineId)
    if (!queued) {
      return null
    }
    const id = this.transaction(() => {
      const all = this.deliveries(pipelineId)
      if (all.some((entry) => entry.status === 'working')) {
        return null
      }
      const rank = (entry: DeliveryRecord) => PIPELINE_BRIEF_PRIORITIES.indexOf(entry.priority)
      const next = all
        .toReversed()
        .filter((entry) => entry.status === 'queued' && this.waitsFor(entry).length === 0)
        .toSorted((a, b) => Number(b.attempt > 0) - Number(a.attempt > 0) || rank(a) - rank(b))[0]
      if (!next) {
        return null
      }
      const used = config ?? next.config
      this.db
        .prepare(
          `UPDATE deliveries SET status = 'working', attempt = attempt + 1, config = ?, next_comment = NULL,
           request_id = NULL, request_text = NULL, requested_at = NULL, nudges = 0, repairs = 0,
           deadline_at = ?, seen_at = ?, ended_at = NULL WHERE id = ?`
        )
        .run(used && JSON.stringify(used), used && now + used.maxHours * 3_600_000, now, next.id)
      this.db
        .prepare(
          'INSERT INTO delivery_attempts (delivery_id, number, comment, started_at) VALUES (?, ?, ?, ?)'
        )
        .run(next.id, next.attempt + 1, next.nextComment, now)
      return next.id
    })
    return id === null ? null : this.delivery(id)
  }

  private whileWorking(id: string, set: string, ...values: (string | number | null)[]): boolean {
    return this.transaction(
      () =>
        Number(
          this.db
            .prepare(`UPDATE deliveries SET ${set} WHERE id = ? AND status = 'working'`)
            .run(...values, id).changes
        ) === 1
    )
  }

  /** Moves the deadline past any time Loom was closed or the computer asleep. */
  deliverySeen(id: string, now = Date.now()): DeliveryRecord {
    this.whileWorking(
      id,
      'deadline_at = deadline_at + CASE WHEN ? - seen_at > ? THEN ? - seen_at ELSE 0 END, seen_at = ?',
      now,
      AWAY_AFTER_MS,
      now,
      now
    )
    return this.delivery(id)
  }

  /** Saved as soon as each exists, so a restart never makes a second one. */
  deliveryPlaced(
    id: string,
    place: { folder: string; workspace: PipelineDeliveryWorkspace }
  ): boolean {
    const { folder, workspace } = place
    return this.whileWorking(id, 'folder = ?, workspace = ?', folder, JSON.stringify(workspace))
  }

  deliverySession(id: string, sessionId: string): boolean {
    return this.whileWorking(id, 'session_id = ?', sessionId)
  }

  /** Reserves the message the work now answers, so a restart resends this one and not another. */
  deliveryAsked(
    id: string,
    request: { id: string; text: string; kind: 'start' | 'nudge' | 'check' | 'repair' },
    now = Date.now()
  ): boolean {
    return this.whileWorking(
      id,
      `request_id = ?, request_text = ?, requested_at = ?,
       nudges = CASE WHEN ? THEN nudges + 1 ELSE 0 END, repairs = repairs + ?`,
      request.id,
      request.text,
      now,
      request.kind === 'nudge' ? 1 : 0,
      request.kind === 'repair' ? 1 : 0
    )
  }

  protected closeAttempt(
    id: string,
    end: { result?: PipelineDeliveryResult; failure?: PipelineDeliveryFailure },
    now: number
  ): void {
    this.db
      .prepare(
        `UPDATE delivery_attempts SET ended_at = ?, result = ?, failure = ?
         WHERE delivery_id = ? AND number = (SELECT attempt FROM deliveries WHERE id = ?)
           AND ended_at IS NULL`
      )
      .run(
        now,
        end.result ? JSON.stringify(end.result) : null,
        end.failure ? JSON.stringify(end.failure) : null,
        id,
        id
      )
  }

  /** Ends the running attempt; false when it already ended. */
  private finish(
    id: string,
    status: PipelineDelivery['status'],
    end: Parameters<PipelineDeliveriesStore['closeAttempt']>[1],
    now: number
  ): boolean {
    return this.transaction(() => {
      if (this.delivery(id).status !== 'working') {
        return false
      }
      this.closeAttempt(id, end, now)
      this.move(id, status, now)
      return true
    })
  }

  protected move(id: string, status: PipelineDelivery['status'], now: number): void {
    this.db
      .prepare('UPDATE deliveries SET status = ?, deadline_at = NULL, ended_at = ? WHERE id = ?')
      .run(status, status === 'queued' ? null : now, id)
    if (status === 'queued' || status === 'returned' || status === 'dropped') {
      this.cancelUnreleased(id, now)
    }
  }

  /** The result it was checked for is no longer the one to release. */
  protected cancelUnreleased(id: string, now: number): void {
    this.db
      .prepare(
        `UPDATE releases SET status = 'canceled', ended_at = ?
         WHERE delivery_id = ? AND status IN ('checking','ready','blocked')`
      )
      .run(now, id)
  }

  deliveryDone(id: string, result: PipelineDeliveryResult, now = Date.now()): boolean {
    return this.finish(id, 'confirming', { result }, now)
  }

  deliveryFailed(id: string, failure: PipelineDeliveryFailure, now = Date.now()): boolean {
    return this.finish(id, 'failed', { failure }, now)
  }

  /** The work found the requirement itself must change: only a discussion and the owner can. */
  deliveryNeedsChange(id: string, note: string, now = Date.now()): boolean {
    return this.transaction(() => {
      if (this.delivery(id).status !== 'working') {
        return false
      }
      this.returnBrief(id, note, now)
      return true
    })
  }

  protected returnBrief(id: string, note: string, now: number): void {
    const failure = { failure: { code: 'pipelineDeliveryReturned' as const }, detail: note }
    this.closeAttempt(id, { failure }, now)
    this.move(id, 'returned', now)
    this.db
      .prepare(
        "UPDATE briefs SET status = 'candidate', return_note = ?, returned = 1 WHERE uid = ?"
      )
      .run(note, this.delivery(id).briefUid)
  }
}
