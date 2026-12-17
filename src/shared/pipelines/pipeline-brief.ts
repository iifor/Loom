// The requirement briefs a discussion's moderator hands Loom: one fenced block, read strictly so a
// bad one is sent back instead of guessed at.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { lastFencedBlock } from '../text/last-fenced-block'

export const PIPELINE_BRIEF_FENCE = 'loom-briefs'
export const PIPELINE_BRIEFS_MAX = 20
export const PIPELINE_BRIEF_PRIORITIES = ['high', 'medium', 'low'] as const
export const PIPELINE_DELIVERABLE_KINDS = ['code', 'video', 'image', 'text', 'other'] as const

const Line = lazyZodSchema(() => z.string().trim().min(1).max(2_000))
const Lines = lazyZodSchema(() => z.array(Line).max(50))

export const PipelineBriefContent = lazyZodSchema(() =>
  z.object({
    title: z.string().trim().min(1).max(200),
    kinds: z.array(z.enum(PIPELINE_DELIVERABLE_KINDS)).min(1).max(5),
    goal: Line,
    scope: Lines.min(1),
    outOfScope: Lines.default([]),
    acceptance: Lines.min(1),
    priority: z.enum(PIPELINE_BRIEF_PRIORITIES),
    priorityReason: Line,
    schedule: z.string().trim().max(500).default(''),
    disputes: Lines.default([])
  })
)
export type PipelineBriefContent = z.infer<typeof PipelineBriefContent>

const ParsedBrief = lazyZodSchema(() =>
  PipelineBriefContent.extend({
    /** The number of the earlier brief this one rewrites. */
    revises: z.number().int().positive().nullish(),
    /** Material numbers of this round. */
    evidence: z.array(z.number().int().positive()).max(500).default([]),
    /** Positions (from 1) of briefs in the same block that must land first. */
    dependsOn: z.array(z.number().int().positive()).max(PIPELINE_BRIEFS_MAX).default([])
  })
)
export type ParsedPipelineBrief = z.infer<typeof ParsedBrief>

const BriefBlock = lazyZodSchema(() =>
  z.object({
    briefs: z.array(ParsedBrief).max(PIPELINE_BRIEFS_MAX),
    reason: z.string().trim().max(4_000).default('')
  })
)

export type PipelineBriefParse =
  | { ok: true; briefs: ParsedPipelineBrief[]; reason: string }
  | { ok: false; errors: string[] }

/** Whether following `dependsOn` from `start` comes back to it. */
function dependsOnItself(briefs: readonly ParsedPipelineBrief[], start: number): boolean {
  const seen = new Set<number>()
  const pending = [...(briefs[start - 1]?.dependsOn ?? [])]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next === start) {
      return true
    }
    if (!seen.has(next)) {
      seen.add(next)
      pending.push(...(briefs[next - 1]?.dependsOn ?? []))
    }
  }
  return false
}

/** Reads the briefs out of the moderator's closing reply. `materials` are the numbers this round
 *  showed; `revisable` the numbers of briefs it may rewrite. */
export function parsePipelineBriefs(
  reply: string,
  known: { materials: ReadonlySet<number>; revisable: ReadonlySet<number> }
): PipelineBriefParse {
  const block = lastFencedBlock(reply, PIPELINE_BRIEF_FENCE)
  if (block === null) {
    return { ok: false, errors: [`There is no complete \`\`\`${PIPELINE_BRIEF_FENCE} block.`] }
  }
  let json: unknown
  try {
    json = JSON.parse(block)
  } catch (error) {
    return { ok: false, errors: [`The block is not valid JSON: ${String(error)}`] }
  }
  const read = BriefBlock.safeParse(json)
  if (!read.success) {
    return {
      ok: false,
      errors: read.error.issues.slice(0, 20).map((issue) => {
        return `${issue.path.join('.') || 'block'}: ${issue.message}`
      })
    }
  }
  const { briefs, reason } = read.data
  const errors: string[] = []
  if (briefs.length === 0 && !reason) {
    errors.push('reason: say why there are no briefs.')
  }
  const revised = new Set<number>()
  briefs.forEach((brief, index) => {
    const at = `briefs.${index}`
    for (const number of brief.evidence) {
      if (!known.materials.has(number)) {
        errors.push(`${at}.evidence: there is no material #${number} in this round.`)
      }
    }
    if (brief.revises != null) {
      if (!known.revisable.has(brief.revises)) {
        errors.push(`${at}.revises: brief ${brief.revises} is not open for rewriting.`)
      } else if (revised.has(brief.revises)) {
        errors.push(`${at}.revises: brief ${brief.revises} is rewritten twice.`)
      }
      revised.add(brief.revises)
    } else if (brief.evidence.length === 0) {
      errors.push(`${at}.evidence: cite at least one material number.`)
    }
    for (const position of brief.dependsOn) {
      if (position > briefs.length || position === index + 1) {
        errors.push(`${at}.dependsOn: ${position} is not another brief in this block.`)
      }
    }
    if (!brief.dependsOn.includes(index + 1) && dependsOnItself(briefs, index + 1)) {
      errors.push(`${at}.dependsOn: these briefs wait for each other, so none could start.`)
    }
  })
  return errors.length > 0 ? { ok: false, errors } : { ok: true, briefs, reason }
}
