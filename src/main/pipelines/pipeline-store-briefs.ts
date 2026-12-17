import { randomUUID } from 'node:crypto'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  PIPELINE_BRIEF_PRIORITIES,
  PipelineBriefContent,
  type ParsedPipelineBrief
} from '../../shared/pipelines/pipeline-brief'
import type { PipelineBrief, PipelineMaterial } from '../../shared/pipelines/pipeline-records'
import { briefRow, materialRow, type BriefRow, type CycleRecord } from './pipeline-rows'
import { PipelineRoundsStore } from './pipeline-store-rounds'

type Evidence = { cycleId: string; number: number }

const BRIEF_SELECT = `SELECT briefs.*, v.content, v.evidence, v.depends_on FROM briefs
  JOIN brief_versions v ON v.uid = briefs.uid AND v.version = briefs.version`

/** What a discussion read and what it settled on. */
export abstract class PipelineBriefsStore extends PipelineRoundsStore {
  materials(cycleId: string): PipelineMaterial[] {
    return this.db
      .prepare('SELECT * FROM materials WHERE cycle_id = ? ORDER BY number')
      .all(cycleId)
      .map(materialRow)
  }

  /** Briefs a discussion of this round may rewrite: its own, and earlier ones left as candidates. */
  revisable(cycleId: string): PipelineBrief[] {
    const { pipelineId } = this.cycle(cycleId)
    return this.briefRows(
      `briefs.pipeline_id = ? AND (status = 'candidate' OR (status = 'pending' AND briefs.cycle_id = ?))
       ORDER BY briefs.number`,
      pipelineId,
      cycleId
    )
  }

  briefs(cycleId: string): PipelineBrief[] {
    return this.briefRows(
      "briefs.cycle_id = ? AND status <> 'dropped' ORDER BY briefs.position",
      cycleId
    )
  }

  candidates(pipelineId: string): PipelineBrief[] {
    return this.briefRows(
      "briefs.pipeline_id = ? AND status = 'candidate' ORDER BY briefs.number",
      pipelineId
    )
  }

  /** A brief as it stood at `version`. */
  briefAt(uid: string, version: number): PipelineBrief {
    const row = this.db
      .prepare(
        `SELECT briefs.*, v.version, v.content, v.evidence, v.depends_on FROM briefs
         JOIN brief_versions v ON v.uid = briefs.uid AND v.version = ? WHERE briefs.uid = ?`
      )
      .get(version, uid)
    if (!row) {
      throw new BotFailureError('pipelineDeliveryGone')
    }
    return this.withEvidence(briefRow(row))
  }

  /** A round for briefs whose work stopped on the requirement itself: nothing to collect, straight
   *  to the discussion. Null while another round is open or none came back. */
  startReturnedRound(pipelineId: string, now = Date.now()): CycleRecord | null {
    const waits = this.db
      .prepare(
        "SELECT 1 FROM briefs WHERE pipeline_id = ? AND returned = 1 AND status = 'candidate'"
      )
      .get(pipelineId)
    if (!waits) {
      return null
    }
    const id = this.transaction(() => {
      if (this.openCycle(pipelineId)) {
        return null
      }
      this.db.prepare('UPDATE briefs SET returned = 0 WHERE pipeline_id = ?').run(pipelineId)
      return this.insertCycle(pipelineId, 'discussing', now)
    })
    return id === null ? null : this.cycle(id)
  }

  private briefRows(where: string, ...params: string[]): PipelineBrief[] {
    return this.db
      .prepare(`${BRIEF_SELECT} WHERE ${where}`)
      .all(...params)
      .map((row) => this.withEvidence(briefRow(row)))
  }

  private withEvidence({ evidence, ...brief }: BriefRow): PipelineBrief {
    const cited = this.db.prepare(
      `SELECT materials.*, cycles.number AS cycle_number FROM materials
       JOIN cycles ON cycles.id = materials.cycle_id WHERE cycle_id = ? AND materials.number = ?`
    )
    return {
      ...brief,
      evidence: evidence.flatMap(({ cycleId, number }) => {
        const row = cited.get(cycleId, number)
        if (!row) {
          return []
        }
        const { title, text } = materialRow(row)
        return [{ cycleNumber: Number(row.cycle_number), number, title, text }]
      })
    }
  }

  /** The discussion's result: rewritten briefs get their next version, new ones a number, and open
   *  ones it left out are dropped. With none, the round ends. */
  finishDiscussion(
    cycleId: string,
    result: { briefs: readonly ParsedPipelineBrief[]; reason: string },
    now = Date.now()
  ): boolean {
    return this.transaction(() => {
      const cycle = this.cycle(cycleId)
      if (cycle.status !== 'discussing') {
        return false
      }
      const open = this.revisable(cycleId)
      const ordered = result.briefs
        .map((brief, index) => ({ brief, from: index + 1 }))
        .toSorted(
          (a, b) =>
            PIPELINE_BRIEF_PRIORITIES.indexOf(a.brief.priority) -
            PIPELINE_BRIEF_PRIORITIES.indexOf(b.brief.priority)
        )
      let last = Number(
        this.db
          .prepare('SELECT COALESCE(MAX(number), 0) AS last FROM briefs WHERE pipeline_id = ?')
          .get(cycle.pipelineId)?.last ?? 0
      )
      const rows = new Map(
        ordered.map(({ brief, from }) => {
          const old = open.find((entry) => entry.number === brief.revises)
          return [
            from,
            old
              ? { uid: old.uid, number: old.number, version: old.version + 1, old: true }
              : { uid: randomUUID(), number: ++last, version: 1, old: false }
          ]
        })
      )
      const keptUids = new Set([...rows.values()].map((row) => row.uid))
      for (const brief of open) {
        if (!keptUids.has(brief.uid)) {
          this.db
            .prepare("UPDATE briefs SET status = 'dropped', returned = 0 WHERE uid = ?")
            .run(brief.uid)
        }
      }
      ordered.forEach(({ brief, from }, position) => {
        const row = rows.get(from)!
        const evidence: Evidence[] = row.old ? this.savedEvidence(row.uid, row.version - 1) : []
        for (const number of brief.evidence) {
          if (!evidence.some((entry) => entry.cycleId === cycleId && entry.number === number)) {
            evidence.push({ cycleId, number })
          }
        }
        this.db
          .prepare(
            `INSERT INTO briefs (uid, pipeline_id, number, version, status, cycle_id, position)
             VALUES (?, ?, ?, ?, 'pending', ?, ?)
             ON CONFLICT(uid) DO UPDATE SET version = excluded.version, status = 'pending',
               cycle_id = excluded.cycle_id, position = excluded.position,
               return_note = NULL, returned = 0`
          )
          .run(row.uid, cycle.pipelineId, row.number, row.version, cycleId, position)
        this.db
          .prepare(
            `INSERT INTO brief_versions (uid, version, cycle_id, content, evidence, depends_on, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            row.uid,
            row.version,
            cycleId,
            JSON.stringify(PipelineBriefContent.parse(brief)),
            JSON.stringify(evidence),
            JSON.stringify(brief.dependsOn.flatMap((on) => rows.get(on)?.uid ?? [])),
            now
          )
      })
      if (ordered.length === 0) {
        this.end(cycleId, 'no_briefs', result.reason, now)
      } else {
        this.db.prepare("UPDATE cycles SET status = 'confirming' WHERE id = ?").run(cycleId)
      }
      return true
    })
  }

  private savedEvidence(uid: string, version: number): Evidence[] {
    const row = this.db
      .prepare('SELECT evidence FROM brief_versions WHERE uid = ? AND version = ?')
      .get(uid, version)
    return row ? JSON.parse(String(row.evidence)) : []
  }
}
