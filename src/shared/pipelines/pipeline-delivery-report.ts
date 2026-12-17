// What the agent that carried out a requirement hands Loom: one fenced block, read strictly. It names
// the requirement version it worked to, so work on another version is refused.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { PIPELINE_CRITERION_OUTCOMES } from './pipeline-delivery'
import { lastFencedBlock } from '../text/last-fenced-block'

export const PIPELINE_DELIVERY_FENCE = 'loom-delivery'
const PATHS_MAX = 200

const Line = lazyZodSchema(() => z.string().trim().min(1).max(4_000))
const Path = lazyZodSchema(() => z.string().trim().min(1).max(4_096))

const Report = lazyZodSchema(() =>
  z.object({
    version: z.number().int().positive(),
    status: z.enum(['ok', 'failed', 'needs_change']),
    summary: Line,
    acceptance: z
      .array(
        z.object({
          /** Position in the requirement's acceptance list, from 1. */
          criterion: z.number().int().positive(),
          outcome: z.enum(PIPELINE_CRITERION_OUTCOMES),
          note: z.string().trim().max(2_000).default(''),
          evidence: z.array(Path).max(20).default([])
        })
      )
      .max(50)
      .default([]),
    files: z
      .array(z.object({ path: Path, title: z.string().trim().max(200).default('') }))
      .max(PATHS_MAX)
      .default([]),
    sendBacks: z.number().int().min(0).max(1_000).default(0),
    risks: z.array(Line).max(50).default([])
  })
)
export type PipelineDeliveryReport = z.infer<typeof Report>

export type PipelineDeliveryReportParse =
  | { ok: true; report: PipelineDeliveryReport }
  | { ok: false; errors: string[] }

/** Null while `said` holds no report; only then is the work still going on. */
export function parsePipelineDeliveryReport(
  said: string,
  brief: { version: number; acceptance: readonly string[] }
): PipelineDeliveryReportParse | null {
  const block = lastFencedBlock(said, PIPELINE_DELIVERY_FENCE)
  if (block === null) {
    return null
  }
  let json: unknown
  try {
    json = JSON.parse(block)
  } catch (error) {
    return { ok: false, errors: [`The block is not valid JSON: ${String(error)}`] }
  }
  const read = Report.safeParse(json)
  if (!read.success) {
    return {
      ok: false,
      errors: read.error.issues
        .slice(0, 20)
        .map((issue) => `${issue.path.join('.') || 'block'}: ${issue.message}`)
    }
  }
  const report = read.data
  const errors: string[] = []
  if (report.version !== brief.version) {
    errors.push(
      `version: the confirmed requirement is version ${brief.version}, not ${report.version}.`
    )
  }
  if (report.status === 'ok') {
    brief.acceptance.forEach((_text, index) => {
      const criterion = index + 1
      const answers = report.acceptance.filter((entry) => entry.criterion === criterion)
      if (answers.length !== 1) {
        errors.push(`acceptance: answer criterion ${criterion} exactly once.`)
      } else if (answers[0].outcome === 'passed' && answers[0].evidence.length === 0) {
        errors.push(`acceptance: criterion ${criterion} passed without an evidence file.`)
      } else if (answers[0].outcome !== 'passed' && !answers[0].note) {
        errors.push(`acceptance: say in note why criterion ${criterion} is ${answers[0].outcome}.`)
      }
    })
    for (const { criterion } of report.acceptance) {
      if (criterion > brief.acceptance.length) {
        errors.push(`acceptance: there is no criterion ${criterion}.`)
      }
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, report }
}
