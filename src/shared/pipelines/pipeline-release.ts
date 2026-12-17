// Putting an accepted result live: what does it, where it stands, and what its owner has to allow.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { PIPELINE_CAPABILITY_ID } from './pipeline-capability'
import type { PipelineDeliveryFailure, PipelineDeliveryFile } from './pipeline-delivery'

const Step = lazyZodSchema(() =>
  z.object({
    capabilityId: z.string().regex(PIPELINE_CAPABILITY_ID),
    params: z.record(z.string().max(64), z.string().max(4_096)).default({})
  })
)
export type PipelineReleaseStep = z.infer<typeof Step>

export const PipelineReleaseConfig = lazyZodSchema(() =>
  z.object({
    /** Looks at the result before its owner is asked; null leaves only Loom's own checks. */
    check: Step.nullable().default(null),
    /** The one script that changes what is live; it also knows how to put it back. */
    deploy: Step,
    /** Looks at what is live afterwards. */
    verify: z
      .discriminatedUnion('kind', [
        z.object({
          kind: z.literal('browser'),
          url: z.url({ protocol: /^https?$/ }).max(2_000),
          steps: z.string().trim().min(1).max(4_000)
        }),
        Step.extend({ kind: z.literal('capability') })
      ])
      .nullable()
      .default(null)
  })
)
export type PipelineReleaseConfig = z.infer<typeof PipelineReleaseConfig>

export type PipelineReleaseStatus =
  | 'checking'
  /** Waits for its owner's yes. */
  | 'ready'
  /** It can't be released as it is; nothing live was touched. */
  | 'blocked'
  | 'releasing'
  | 'verifying'
  | 'released'
  | 'rolling_back'
  | 'rolled_back'
  /** The script reported that nothing went live. */
  | 'failed'
  /** What is live is unknown or known bad, and only its owner can tell what to do. */
  | 'stuck'
  /** The result it was for moved on first. */
  | 'canceled'

export const PIPELINE_RELEASE_LIVE: readonly PipelineReleaseStatus[] = [
  'releasing',
  'verifying',
  'rolling_back'
]

export type PipelineReleaseRisk =
  | { from: 'script'; title: string; detail: string; undo: string }
  /** Lines Loom itself found in the change that look like they alter or delete stored data. */
  | { from: 'loom'; found: string[] }

export type PipelineReleaseVerdict = {
  outcome: 'passed' | 'failed' | 'unchecked'
  summary: string
  checks: { text: string; outcome: 'passed' | 'failed' | 'unchecked'; note: string }[]
  evidence: PipelineDeliveryFile[]
}

export type PipelineRelease = {
  id: string
  deliveryId: string
  status: PipelineReleaseStatus
  checkSummary: string | null
  risks: PipelineReleaseRisk[]
  /** Names the result, the script, its settings and the risks; the owner's yes is for exactly this. */
  digest: string | null
  deploySummary: string | null
  url: string | null
  verdict: PipelineReleaseVerdict | null
  failure: PipelineDeliveryFailure | null
  /** Its script has a way back, and nothing newer went live since. */
  canRollBack: boolean
  /** The agent that checks what is live. */
  sessionId: string | null
  asking: boolean
  createdAt: number
  releasedAt: number | null
  endedAt: number | null
}

const DeliveryId = lazyZodSchema(() => z.object({ deliveryId: z.string().min(1).max(200) }))

export const PipelineReleaseApprove = lazyZodSchema(() =>
  DeliveryId.extend({ digest: z.string().min(1).max(200), risksAccepted: z.boolean() })
)
export const PipelineCredentialSet = lazyZodSchema(() =>
  z.object({
    capabilityId: z.string().regex(PIPELINE_CAPABILITY_ID),
    name: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
    /** Null forgets it. */
    value: z.string().min(1).max(16_384).nullable()
  })
)
