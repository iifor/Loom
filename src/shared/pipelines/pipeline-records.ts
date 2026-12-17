// A pipeline (one configured scenario), its rounds, and the briefs they produced, as clients read them.
import * as z from 'zod'
import type { BotFailure } from '../bots/bot-failure-copy'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { PipelineBriefContent } from './pipeline-brief'
import { PIPELINE_CAPABILITY_ID, type PipelineMaterialInput } from './pipeline-capability'
import {
  PipelineDeliveryConfig,
  type PipelineDelivery,
  type PipelineDeliveryAttempt
} from './pipeline-delivery'
import { PipelineReleaseConfig, type PipelineRelease } from './pipeline-release'

const BotId = lazyZodSchema(() => z.string().min(1).max(200))

export const PipelineDiscussion = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    /** A standing group: each round opens a new thread in it, under the group's own settings. */
    z.object({ kind: z.literal('group'), groupId: z.string().min(1).max(200) }),
    /** A group made for one round. */
    z.object({
      kind: z.literal('temporary'),
      moderatorBotId: BotId,
      members: z
        .array(z.object({ botId: BotId, role: z.string().trim().max(1_000).default('') }))
        .min(1)
        .max(8),
      rounds: z.number().int().min(1).max(10).default(3)
    })
  ])
)
export type PipelineDiscussion = z.infer<typeof PipelineDiscussion>

const Collect = lazyZodSchema(() =>
  z.object({
    capabilityId: z.string().regex(PIPELINE_CAPABILITY_ID),
    params: z.record(z.string().max(64), z.string().max(4_096)).default({})
  })
)

export const PipelineConfig = lazyZodSchema(() =>
  z.object({
    name: z.string().trim().min(1).max(60),
    /** What the scenario is and what its owner wants from it; every discussion reads it. */
    goal: z.string().trim().min(1).max(8_000),
    /** An automation schedule; null runs only by hand. */
    schedule: z.string().trim().min(1).max(500).nullable(),
    minNewItems: z.number().int().min(1).max(1_000).default(1),
    collect: Collect,
    discussion: PipelineDiscussion,
    /** Null leaves carrying out confirmed requirements to the owner. */
    delivery: PipelineDeliveryConfig.nullable().default(null),
    /** Null leaves putting accepted results live to the owner. Ignored without `delivery`. */
    release: PipelineReleaseConfig.nullable().default(null)
  })
)
export type PipelineConfig = z.infer<typeof PipelineConfig>

export type PipelineCycleStatus = 'collecting' | 'discussing' | 'confirming' | 'failed' | 'done'
export type PipelineCycleOutcome =
  | 'too_few_items'
  | 'no_briefs'
  | 'confirmed'
  | 'skipped'
  | 'canceled'

export type PipelineFailure = {
  stage: 'collect' | 'discuss'
  failure: BotFailure
  /** What the script or parser said, as it said it. */
  detail: string | null
}

export type PipelineCycle = {
  id: string
  pipelineId: string
  number: number
  status: PipelineCycleStatus
  outcome: PipelineCycleOutcome | null
  /** Why there were no briefs, or what the collector said. */
  note: string | null
  failure: PipelineFailure | null
  materialCount: number
  waitingCount: number
  groupId: string | null
  threadId: string | null
  startedAt: number
  endedAt: number | null
}

export type PipelineMaterial = {
  number: number
  itemId: string
  title: string | null
  text: string
  url: string | null
  author: string | null
  createdAt: string | null
}

export type PipelineBriefStatus = 'pending' | 'candidate' | 'confirmed' | 'dropped'

export type PipelineBrief = {
  uid: string
  number: number
  version: number
  status: PipelineBriefStatus
  content: PipelineBriefContent
  /** What it cites, including materials an earlier round discussed. */
  evidence: { cycleNumber: number; number: number; title: string | null; text: string }[]
  dependsOn: string[]
  cycleId: string
  /** Why work on it stopped, until a discussion rewrites it. */
  returnNote: string | null
}

export type PipelineSummary = {
  id: string
  config: PipelineConfig
  paused: boolean
  nextRunAt: number | null
  cycle: PipelineCycle | null
  /** The requirement being carried out or waiting for the owner, if any. */
  delivery: PipelineDelivery | null
}

export type PipelineDeliveryDetail = {
  pipeline: PipelineSummary
  delivery: PipelineDelivery
  /** At the version the work is for. */
  brief: PipelineBrief
  attempts: PipelineDeliveryAttempt[]
  /** Of the latest result; null until its checks begin. */
  release: PipelineRelease | null
  /** Its chat waits for an answer or a permission. */
  asking: boolean
}

export type PipelineCycleDetail = {
  pipeline: PipelineSummary
  cycle: PipelineCycle
  materials: PipelineMaterial[]
  briefs: PipelineBrief[]
}

const PipelineId = lazyZodSchema(() => z.object({ pipelineId: z.string().min(1).max(200) }))
const CycleId = lazyZodSchema(() => z.object({ cycleId: z.string().min(1).max(200) }))

export const PipelineCreate = lazyZodSchema(() => z.object({ config: PipelineConfig }))
export const PipelineUpdate = lazyZodSchema(() =>
  PipelineId.extend({ config: PipelineConfig.optional(), paused: z.boolean().optional() })
)
export const PipelineTarget = PipelineId
export const PipelineCycleTarget = CycleId
/** The owner's choice, for exactly the brief versions they were shown. */
export const PipelineConfirm = lazyZodSchema(() =>
  CycleId.extend({
    briefs: z
      .array(z.object({ uid: z.string().min(1), version: z.number().int().positive() }))
      .min(1)
      .max(50)
  })
)
export const PipelineSendBack = lazyZodSchema(() =>
  CycleId.extend({ comment: z.string().trim().min(1).max(8_000) })
)
export const PipelineTryCollect = lazyZodSchema(() => z.object({ collect: Collect }))
export type PipelineCollectTrial = {
  summary: string
  count: number
  items: PipelineMaterialInput[]
}
export const PipelineTrust = lazyZodSchema(() =>
  z.object({ capabilityId: z.string().regex(PIPELINE_CAPABILITY_ID), hash: z.string().min(1) })
)
