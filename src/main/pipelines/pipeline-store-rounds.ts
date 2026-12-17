import { randomUUID } from 'node:crypto'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  PipelineMaterialInput,
  type PipelineMaterialInput as MaterialInput
} from '../../shared/pipelines/pipeline-capability'
import type { PipelineCycleOutcome, PipelineFailure } from '../../shared/pipelines/pipeline-records'
import type { CycleRecord } from './pipeline-rows'
import { PipelineRecordsStore } from './pipeline-store-records'

/** A round from its start to its discussion. */
export abstract class PipelineRoundsStore extends PipelineRecordsStore {
  startCycle(pipelineId: string, now = Date.now()): CycleRecord {
    return this.cycle(
      this.transaction(() => {
        if (this.openCycle(pipelineId)) {
          throw new BotFailureError('pipelineRoundOpen')
        }
        return this.insertCycle(pipelineId, 'collecting', now)
      })
    )
  }

  protected insertCycle(
    pipelineId: string,
    status: 'collecting' | 'discussing',
    now: number
  ): string {
    const id = randomUUID()
    const { config } = this.get(pipelineId)
    const last = this.cycles(pipelineId, 1)[0]?.number ?? 0
    this.db
      .prepare(
        `INSERT INTO cycles (id, pipeline_id, number, config, status, started_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, pipelineId, last + 1, JSON.stringify(config), status, now)
    return id
  }

  /** Saves what a collector returned; with enough waiting, numbers as many as `fits` takes for this
   *  round, else ends it and leaves them waiting. */
  finishCollect(
    cycleId: string,
    output: { summary: string; items: readonly MaterialInput[] },
    fits: (materials: readonly MaterialInput[]) => number,
    now = Date.now()
  ): CycleRecord {
    this.transaction(() => {
      const cycle = this.cycle(cycleId)
      if (cycle.status !== 'collecting') {
        return
      }
      const save = this.db.prepare(
        `INSERT INTO materials (pipeline_id, item_id, content, collected_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(pipeline_id, item_id) DO UPDATE SET content = excluded.content
         WHERE cycle_id IS NULL`
      )
      for (const item of output.items) {
        save.run(cycle.pipelineId, item.id, JSON.stringify(item), now)
      }
      const waiting = this.db
        .prepare(
          `SELECT item_id, content FROM materials WHERE pipeline_id = ? AND cycle_id IS NULL
           ORDER BY collected_at, rowid`
        )
        .all(cycle.pipelineId)
        .map((row) => PipelineMaterialInput.parse(JSON.parse(String(row.content))))
      if (waiting.length < cycle.config.minNewItems) {
        this.end(cycleId, 'too_few_items', output.summary, now)
        this.db
          .prepare('UPDATE cycles SET waiting_count = ? WHERE id = ?')
          .run(waiting.length, cycleId)
        return
      }
      const taken = waiting.slice(0, Math.max(1, fits(waiting)))
      const number = this.db.prepare(
        'UPDATE materials SET cycle_id = ?, number = ? WHERE pipeline_id = ? AND item_id = ?'
      )
      taken.forEach((item, index) => number.run(cycleId, index + 1, cycle.pipelineId, item.id))
      this.db
        .prepare(
          "UPDATE cycles SET status = 'discussing', note = ?, waiting_count = ? WHERE id = ?"
        )
        .run(output.summary || null, waiting.length - taken.length, cycleId)
    })
    return this.cycle(cycleId)
  }

  /** The room this round talks in, saved before anything is posted there. */
  roomOpened(cycleId: string, groupId: string, threadId: string | null): void {
    this.transaction(() => {
      this.db
        .prepare(
          "UPDATE cycles SET group_id = ?, thread_id = ? WHERE id = ? AND status = 'discussing'"
        )
        .run(groupId, threadId, cycleId)
    })
  }

  /** Reserves the post the round now waits on, so a restart sends this one and not another. */
  requestPosted(cycleId: string, messageId: string, repair: boolean): boolean {
    return this.transaction(
      () =>
        Number(
          this.db
            .prepare(
              `UPDATE cycles SET request_message_id = ?, repairs = CASE WHEN ? THEN repairs + 1 ELSE 0 END
               WHERE id = ? AND status = 'discussing'`
            )
            .run(messageId, repair ? 1 : 0, cycleId).changes
        ) === 1
    )
  }

  fail(cycleId: string, failure: PipelineFailure): boolean {
    return this.transaction(
      () =>
        Number(
          this.db
            .prepare(
              "UPDATE cycles SET status = 'failed', failure = ? WHERE id = ? AND status IN ('collecting','discussing')"
            )
            .run(JSON.stringify(failure), cycleId).changes
        ) === 1
    )
  }

  /** Puts a failed round back at the stage it failed in. */
  retry(cycleId: string): CycleRecord {
    this.transaction(() => {
      const cycle = this.cycle(cycleId)
      if (cycle.status !== 'failed' || !cycle.failure) {
        throw new BotFailureError('pipelineRoundMoved')
      }
      this.db
        .prepare(
          `UPDATE cycles SET status = ?, failure = NULL, repairs = 0, group_id = NULL,
           thread_id = NULL, request_message_id = NULL WHERE id = ?`
        )
        .run(cycle.failure.stage === 'collect' ? 'collecting' : 'discussing', cycleId)
    })
    return this.cycle(cycleId)
  }

  protected end(
    cycleId: string,
    outcome: PipelineCycleOutcome,
    note: string | null,
    now: number
  ): void {
    this.db
      .prepare(
        `UPDATE cycles SET status = 'done', outcome = ?, note = COALESCE(?, note), failure = NULL,
         ended_at = ? WHERE id = ?`
      )
      .run(outcome, note || null, now, cycleId)
  }
}
