import { randomUUID } from 'node:crypto'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  PipelineConfig,
  type PipelineConfig as Config
} from '../../shared/pipelines/pipeline-records'
import type SyncDatabase from '../sqlite/sync-database'
import { cycleRow, pipelineRow, type CycleRecord, type PipelineRecord } from './pipeline-rows'

const CYCLE_SELECT = `SELECT cycles.*, (SELECT COUNT(*) FROM materials WHERE cycle_id = cycles.id)
  AS material_count FROM cycles`

/** Pipelines themselves, and reading their rounds. */
export abstract class PipelineRecordsStore {
  constructor(
    protected readonly db: SyncDatabase,
    private readonly readOnly: boolean
  ) {}

  close(): void {
    this.db.close()
  }

  protected transaction<T>(work: () => T): T {
    if (this.readOnly) {
      throw new BotFailureError('pipelineNewerFile')
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK')
      }
      throw error
    }
  }

  list(): PipelineRecord[] {
    return this.db
      .prepare('SELECT * FROM pipelines WHERE deleted_at IS NULL ORDER BY created_at, id')
      .all()
      .map(pipelineRow)
  }

  get(id: string): PipelineRecord {
    const row = this.db
      .prepare('SELECT * FROM pipelines WHERE id = ? AND deleted_at IS NULL')
      .get(id)
    if (!row) {
      throw new BotFailureError('pipelineGone')
    }
    return pipelineRow(row)
  }

  create(config: Config, now = Date.now()): PipelineRecord {
    const id = randomUUID()
    this.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO pipelines (id, config, scheduled_through, created_at) VALUES (?, ?, ?, ?)'
        )
        .run(id, JSON.stringify(PipelineConfig.parse(config)), now, now)
    })
    return this.get(id)
  }

  update(
    id: string,
    changes: { config?: Config; paused?: boolean },
    now = Date.now()
  ): PipelineRecord {
    this.transaction(() => {
      const previous = this.get(id)
      const config = changes.config ? PipelineConfig.parse(changes.config) : previous.config
      const paused = changes.paused ?? previous.paused
      // A new or resumed schedule starts from now, never from a time it would have run at.
      const restarts = config.schedule !== previous.config.schedule || (previous.paused && !paused)
      this.db
        .prepare('UPDATE pipelines SET config = ?, paused = ?, scheduled_through = ? WHERE id = ?')
        .run(JSON.stringify(config), paused ? 1 : 0, restarts ? now : previous.scheduledThrough, id)
    })
    return this.get(id)
  }

  delete(id: string, now = Date.now()): void {
    this.transaction(() => {
      this.get(id)
      if (this.openCycle(id)) {
        throw new BotFailureError('pipelineRoundOpen')
      }
      const working = this.db
        .prepare(
          `SELECT 1 FROM deliveries WHERE pipeline_id = ? AND status = 'working'
           UNION ALL SELECT 1 FROM releases WHERE pipeline_id = ?
             AND status IN ('releasing','verifying','rolling_back')`
        )
        .get(id, id)
      if (working) {
        throw new BotFailureError('pipelineDeliveryOpen')
      }
      this.db.prepare('UPDATE pipelines SET deleted_at = ? WHERE id = ?').run(now, id)
    })
  }

  scheduledThrough(id: string, at: number): void {
    this.transaction(() => {
      this.db
        .prepare('UPDATE pipelines SET scheduled_through = MAX(scheduled_through, ?) WHERE id = ?')
        .run(at, id)
    })
  }

  cycle(id: string): CycleRecord {
    const row = this.db.prepare(`${CYCLE_SELECT} WHERE id = ?`).get(id)
    if (!row) {
      throw new BotFailureError('pipelineRoundGone')
    }
    return cycleRow(row)
  }

  cycles(pipelineId: string, limit = 50): CycleRecord[] {
    return this.db
      .prepare(`${CYCLE_SELECT} WHERE pipeline_id = ? ORDER BY number DESC LIMIT ?`)
      .all(pipelineId, limit)
      .map(cycleRow)
  }

  openCycle(pipelineId: string): CycleRecord | null {
    const row = this.db
      .prepare(`${CYCLE_SELECT} WHERE pipeline_id = ? AND status <> 'done'`)
      .get(pipelineId)
    return row ? cycleRow(row) : null
  }

  openCycles(): CycleRecord[] {
    return this.db
      .prepare(
        `${CYCLE_SELECT} WHERE status <> 'done'
         AND pipeline_id IN (SELECT id FROM pipelines WHERE deleted_at IS NULL)`
      )
      .all()
      .map(cycleRow)
  }
}
