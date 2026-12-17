// Pipelines, their rounds, materials, briefs and the owner's decisions. Every step of a round is one
// transaction that checks the status it leaves, so a replayed or late step changes nothing.
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import type { PipelineCycle } from '../../shared/pipelines/pipeline-records'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import SyncDatabase from '../sqlite/sync-database'
import { migratePipelines } from './pipeline-schema'
import type { CycleRecord } from './pipeline-rows'
import { PipelineDeliveryDecisionsStore } from './pipeline-store-delivery-decisions'

export class PipelineStore extends PipelineDeliveryDecisionsStore {
  static open(path: string): PipelineStore {
    const db = new SyncDatabase(path)
    db.pragma('journal_mode = WAL')
    db.pragma('busy_timeout = 5000')
    const access = migratePipelines(db)
    if (path !== ':memory:') {
      hardenSqliteDatabaseFiles(path)
    }
    return new PipelineStore(db, access === 'read-only')
  }

  private decide(
    cycleId: string,
    decision: 'confirm' | 'send_back' | 'skip' | 'cancel',
    briefs: readonly { uid: string; version: number }[],
    by: string,
    comment: string | null,
    now: number
  ): void {
    this.db
      .prepare(
        `INSERT INTO approvals (cycle_id, decision, briefs, comment, decided_by, decided_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(cycleId, decision, JSON.stringify(briefs), comment, by, now)
  }

  private requireConfirming(cycleId: string): void {
    if (this.cycle(cycleId).status !== 'confirming') {
      throw new BotFailureError('pipelineRoundMoved')
    }
  }

  /** Locks the chosen briefs at the versions the owner saw; the rest wait as candidates. */
  confirm(
    cycleId: string,
    chosen: readonly { uid: string; version: number }[],
    by: string,
    now = Date.now()
  ): void {
    this.transaction(() => {
      this.requireConfirming(cycleId)
      const briefs = this.briefs(cycleId)
      for (const { uid, version } of chosen) {
        if (!briefs.some((brief) => brief.uid === uid && brief.version === version)) {
          throw new BotFailureError('pipelineBriefChanged')
        }
      }
      for (const { uid } of briefs) {
        this.db
          .prepare('UPDATE briefs SET status = ? WHERE uid = ?')
          .run(chosen.some((entry) => entry.uid === uid) ? 'confirmed' : 'candidate', uid)
      }
      this.decide(cycleId, 'confirm', chosen, by, null, now)
      this.enqueueDeliveries(this.cycle(cycleId).pipelineId, chosen, now)
      this.end(cycleId, 'confirmed', null, now)
    })
  }

  sendBack(cycleId: string, comment: string, by: string, now = Date.now()): CycleRecord {
    this.transaction(() => {
      this.requireConfirming(cycleId)
      this.decide(cycleId, 'send_back', this.shown(cycleId), by, comment, now)
      this.db
        .prepare(
          "UPDATE cycles SET status = 'discussing', request_message_id = NULL, repairs = 0 WHERE id = ?"
        )
        .run(cycleId)
    })
    return this.cycle(cycleId)
  }

  skip(cycleId: string, by: string, now = Date.now()): void {
    this.transaction(() => {
      this.requireConfirming(cycleId)
      this.decide(cycleId, 'skip', this.shown(cycleId), by, null, now)
      this.db
        .prepare("UPDATE briefs SET status = 'candidate' WHERE cycle_id = ? AND status = 'pending'")
        .run(cycleId)
      this.end(cycleId, 'skipped', null, now)
    })
  }

  /** Gives up an unfinished round; its materials wait for the next one. */
  cancel(cycleId: string, by: string, now = Date.now()): void {
    this.transaction(() => {
      const { status } = this.cycle(cycleId)
      if (status === 'done' || status === 'confirming') {
        throw new BotFailureError('pipelineRoundMoved')
      }
      const cited = this.briefs(cycleId).length > 0
      if (!cited) {
        this.db
          .prepare('UPDATE materials SET cycle_id = NULL, number = NULL WHERE cycle_id = ?')
          .run(cycleId)
      }
      this.db
        .prepare("UPDATE briefs SET status = 'candidate' WHERE cycle_id = ? AND status = 'pending'")
        .run(cycleId)
      this.decide(cycleId, 'cancel', [], by, null, now)
      this.end(cycleId, 'canceled', null, now)
    })
  }

  private shown(cycleId: string): { uid: string; version: number }[] {
    return this.briefs(cycleId).map(({ uid, version }) => ({ uid, version }))
  }

  /** The owner's comment that sent the round back, if its latest decision did. */
  sentBackWith(cycleId: string): string | null {
    const row = this.db
      .prepare(
        'SELECT decision, comment FROM approvals WHERE cycle_id = ? ORDER BY id DESC LIMIT 1'
      )
      .get(cycleId)
    return row?.decision === 'send_back' ? String(row.comment) : null
  }

  trusts(capabilityId: string, hash: string): boolean {
    return Boolean(
      this.db
        .prepare('SELECT 1 AS found FROM capability_trust WHERE capability_id = ? AND hash = ?')
        .get(capabilityId, hash)
    )
  }

  trust(capabilityId: string, hash: string, now = Date.now()): void {
    this.transaction(() => {
      this.db
        .prepare(
          'INSERT OR IGNORE INTO capability_trust (capability_id, hash, trusted_at) VALUES (?, ?, ?)'
        )
        .run(capabilityId, hash, now)
    })
  }
}

/** A round as clients see it. */
export function publicCycle(record: CycleRecord): PipelineCycle {
  const { config: _config, requestMessageId: _request, repairs: _repairs, ...cycle } = record
  return cycle
}
