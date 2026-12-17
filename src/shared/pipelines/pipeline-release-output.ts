// What release scripts and the agent that checks a live site report back, read strictly.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { lastFencedBlock } from '../text/last-fenced-block'

export const PIPELINE_CHECK_FENCE = 'loom-check'

const RESTORE_MAX = 64 * 1024
const Status = lazyZodSchema(() => z.enum(['ok', 'failed', 'needs_owner']))
const Summary = lazyZodSchema(() => z.string().trim().max(4_000).default(''))

export const PipelineReleaseCheckOutput = lazyZodSchema(() =>
  z.object({
    status: Status,
    summary: Summary,
    risks: z
      .array(
        z.object({
          title: z.string().trim().min(1).max(300),
          detail: z.string().trim().max(2_000).default(''),
          undo: z.string().trim().max(2_000).default('')
        })
      )
      .max(50)
      .default([])
  })
)
export type PipelineReleaseCheckOutput = z.infer<typeof PipelineReleaseCheckOutput>

/** `failed` claims that nothing live changed; a script that can't promise that exits with an error. */
export const PipelineDeployOutput = lazyZodSchema(() =>
  z.object({
    status: Status,
    summary: Summary,
    url: z
      .url({ protocol: /^https?$/ })
      .max(2_000)
      .optional(),
    /** Handed back to the script's rollback command as it is. */
    restore: z
      .unknown()
      .refine((value) => JSON.stringify(value ?? null).length <= RESTORE_MAX, 'is over 64 KB')
      .optional()
  })
)
export type PipelineDeployOutput = z.infer<typeof PipelineDeployOutput>

export const PipelineStepOutput = lazyZodSchema(() =>
  z.object({ status: Status, summary: Summary })
)

const Outcome = lazyZodSchema(() => z.enum(['passed', 'failed', 'unchecked']))
const CheckReport = lazyZodSchema(() =>
  z.object({
    outcome: Outcome,
    summary: z.string().trim().min(1).max(4_000),
    checks: z
      .array(
        z.object({
          text: z.string().trim().min(1).max(1_000),
          outcome: Outcome,
          note: z.string().trim().max(2_000).default('')
        })
      )
      .min(1)
      .max(50),
    evidence: z.array(z.string().trim().min(1).max(4_096)).max(50).default([])
  })
)
export type PipelineCheckReport = z.infer<typeof CheckReport>

/** Null while `said` holds no report. A failed check puts the old version back, so a report that
 *  contradicts itself is refused rather than guessed at. */
export function parsePipelineCheckReport(
  said: string
): { ok: true; report: PipelineCheckReport } | { ok: false; error: string } | null {
  const block = lastFencedBlock(said, PIPELINE_CHECK_FENCE)
  if (block === null) {
    return null
  }
  let json: unknown
  try {
    json = JSON.parse(block)
  } catch (error) {
    return { ok: false, error: `The block is not valid JSON: ${String(error)}` }
  }
  const read = CheckReport.safeParse(json)
  if (!read.success) {
    const issue = read.error.issues[0]
    return { ok: false, error: `${issue.path.join('.') || 'block'}: ${issue.message}` }
  }
  const { outcome, checks } = read.data
  const failed = checks.some((entry) => entry.outcome === 'failed')
  const passed = checks.every((entry) => entry.outcome === 'passed')
  if (failed !== (outcome === 'failed') || passed !== (outcome === 'passed')) {
    return {
      ok: false,
      error: 'outcome: "failed" if any check failed, "passed" only if all passed, else "unchecked".'
    }
  }
  return { ok: true, report: read.data }
}
