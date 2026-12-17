// Carrying out a confirmed requirement: where it is made, where it stands, and what came of it.
import * as z from 'zod'
import type { BotFailure } from '../bots/bot-failure-copy'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { PipelineBriefContent } from './pipeline-brief'
import { PIPELINE_CAPABILITY_ID } from './pipeline-capability'
import type { PipelineReleaseStatus } from './pipeline-release'

export const PipelineDeliveryConfig = lazyZodSchema(() =>
  z.object({
    place: z.discriminatedUnion('kind', [
      /** A new workspace of this project for each requirement. */
      z.object({ kind: z.literal('project'), projectId: z.string().min(1).max(500) }),
      /** A new empty folder for each requirement. */
      z.object({ kind: z.literal('folder') })
    ]),
    /** One of the saved collaboration flows; null is the default one. */
    flowId: z.string().min(1).max(200).nullable().default(null),
    /** Scripts and skills the work may use. */
    capabilityIds: z.array(z.string().regex(PIPELINE_CAPABILITY_ID)).max(16).default([]),
    /** How often one stage may send work back before it stops. */
    maxSendBacks: z.number().int().min(1).max(9).default(2),
    maxHours: z.number().int().min(1).max(24).default(3)
  })
)
export type PipelineDeliveryConfig = z.infer<typeof PipelineDeliveryConfig>

export type PipelineDeliveryStatus =
  | 'queued'
  | 'working'
  /** Finished; the owner looks at it. */
  | 'confirming'
  | 'failed'
  | 'accepted'
  /** Its requirement went back to a discussion. */
  | 'returned'
  | 'dropped'

export type PipelineDeliveryFile = {
  /** Where it is on its host. */
  path: string
  /** Relative to the delivery's folder or workspace. */
  name: string
  title: string
  size: number
  sha256: string
}

export type PipelineDeliveryCode = {
  base: string
  commit: string
  branch: string | null
  files: { path: string; added: number | null; deleted: number | null }[]
}

/** `unchecked`: only a person can tell, such as on a real phone. */
export const PIPELINE_CRITERION_OUTCOMES = ['passed', 'failed', 'unchecked'] as const
export type PipelineCriterionOutcome = (typeof PIPELINE_CRITERION_OUTCOMES)[number]

export type PipelineDeliveryResult = {
  summary: string
  acceptance: {
    criterion: number
    outcome: PipelineCriterionOutcome
    note: string
    /** Positions in `evidence`. */
    evidence: number[]
  }[]
  evidence: PipelineDeliveryFile[]
  files: PipelineDeliveryFile[]
  code: PipelineDeliveryCode | null
  sendBacks: number
  risks: string[]
  /** Names the commit and every file's bytes; accepting is for exactly this. */
  digest: string
}

export type PipelineDeliveryWorkspace = {
  /** The workspace's key, as tabs and notices name it. */
  key: string
  path: string
  branch: string | null
  /** The commit the work began at; null outside Git. */
  base: string | null
}

export type PipelineDeliveryFailure = { failure: BotFailure; detail: string | null }

export type PipelineDelivery = {
  id: string
  pipelineId: string
  briefUid: string
  briefNumber: number
  briefVersion: number
  title: string
  priority: PipelineBriefContent['priority']
  status: PipelineDeliveryStatus
  /** How many times it was started. */
  attempt: number
  /** Where putting its latest result live stands; null when that has not begun. */
  release: PipelineReleaseStatus | null
  /** Titles of unfinished requirements it waits for while queued. */
  waitsFor: string[]
  workspace: PipelineDeliveryWorkspace | null
  sessionId: string | null
  /** Evidence and other files go here. */
  folder: string | null
  deadlineAt: number | null
  createdAt: number
  endedAt: number | null
}

export type PipelineDeliveryAttempt = {
  number: number
  /** What the owner asked for when it was sent back. */
  comment: string | null
  startedAt: number
  endedAt: number | null
  result: PipelineDeliveryResult | null
  failure: PipelineDeliveryFailure | null
}

const DeliveryId = lazyZodSchema(() => z.object({ deliveryId: z.string().min(1).max(200) }))
const Comment = lazyZodSchema(() => z.string().trim().min(1).max(8_000))

export const PipelineDeliveryTarget = DeliveryId
/** The owner's yes, for exactly the content they were shown. */
export const PipelineDeliveryAccept = lazyZodSchema(() =>
  DeliveryId.extend({ digest: z.string().min(1).max(200) })
)
export const PipelineDeliveryComment = lazyZodSchema(() => DeliveryId.extend({ comment: Comment }))
export const PipelineDeliveryFileRead = lazyZodSchema(() =>
  DeliveryId.extend({ sha256: z.string().min(1).max(200) })
)
export type PipelineDeliveryFileContent =
  | { kind: 'image'; dataUrl: string }
  | { kind: 'text'; text: string }
  /** Not a kind Loom shows here, or too big. */
  | { kind: 'other' }
