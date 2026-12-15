import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import {
  FEATURE_INTERACTION_CATEGORIES,
  getFeatureInteractionCategory
} from '../../feature-education/interactions/feature-interaction-categories'
import { FEATURE_INTERACTION_IDS } from '../../feature-education/interactions/feature-interaction-catalog'
import { FEATURE_INTERACTION_USAGE_BUCKETS } from '../../feature-education/interactions/feature-interaction-usage-buckets'
import {
  agentKindSchema,
  errorClassSchema,
  launchSourceSchema,
  repoMethodSchema,
  requestKindSchema,
  workspaceSourceSchema
} from './telemetry-property-schemas'
import { workspaceCreatedTimingProperties } from './telemetry-workspace-create-schemas'

// Cohort signal (repo count at emit time); `.optional()` lets a fail-soft `undefined` validate. See docs/onboarding-funnel-cohort-addendum.md.
export const nthRepoAddedSchema = lazyZodSchema(() => z.number().int().nonnegative().optional())

export const appOpenedSchema = lazyZodSchema(() =>
  z
    .object({
      nth_repo_added: nthRepoAddedSchema,
      agent_dashboard_enabled: z.boolean().optional(),
      bun_aot_runtime_enabled: z.boolean().optional(),
      // Accept retired sampling fields from older callers; current builds no longer emit them.
      tab_close_sampled: z.boolean().optional(),
      tab_close_sample_rate: z.literal(0.1).optional()
    })
    .strict()
)

export const featureInteractionIdSchema = lazyZodSchema(() => z.enum(FEATURE_INTERACTION_IDS))
export const featureInteractionCategorySchema = lazyZodSchema(() =>
  z.enum(FEATURE_INTERACTION_CATEGORIES)
)
export const featureInteractionUsageBucketSchema = lazyZodSchema(() =>
  z.enum(FEATURE_INTERACTION_USAGE_BUCKETS)
)
export const featureInteractionUsageBucketSourceSchema = lazyZodSchema(() =>
  z.enum(['crossed_now', 'observed_existing'])
)
export const featureInteractionUsageBucketReachedSchema = lazyZodSchema(() =>
  z
    .object({
      feature_id: featureInteractionIdSchema,
      feature_category: featureInteractionCategorySchema,
      count_bucket: featureInteractionUsageBucketSchema,
      bucket_source: featureInteractionUsageBucketSourceSchema,
      nth_repo_added: nthRepoAddedSchema
    })
    .strict()
    .refine((value) => getFeatureInteractionCategory(value.feature_id) === value.feature_category, {
      message: 'feature_category must match feature_id',
      path: ['feature_category']
    })
)

export const repoAddedSchema = lazyZodSchema(() =>
  z
    // Unknown git-ness must omit rather than guess false; optional keeps undetectable paths valid.
    .object({
      method: repoMethodSchema,
      is_git_repo: z.boolean().optional(),
      nth_repo_added: nthRepoAddedSchema
    })
    .strict()
)

export const workspaceCreatedSchema = lazyZodSchema(() =>
  z
    .object({
      source: workspaceSourceSchema,
      from_existing_branch: z.boolean(),
      nth_repo_added: nthRepoAddedSchema,
      ...workspaceCreatedTimingProperties
    })
    .strict()
)

export const agentStartedSchema = lazyZodSchema(() =>
  z
    .object({
      semantics_version: z.literal(2).optional(),
      backend: z.enum(['pty', 'structured']).optional(),
      agent_kind: agentKindSchema,
      launch_source: launchSourceSchema,
      request_kind: requestKindSchema,
      nth_repo_added: nthRepoAddedSchema
    })
    .strict()
)
export const agentPromptSentSchema = lazyZodSchema(() =>
  z
    .object({
      agent_kind: agentKindSchema,
      launch_source: launchSourceSchema,
      request_kind: requestKindSchema,
      nth_repo_added: nthRepoAddedSchema,
      sample_rate: z.literal(0.01).optional()
    })
    .strict()
)

// Enum-only by design: `.strict()` blocks `error_message`/`error_stack`, keeping raw user/path content off the wire.
export const agentErrorSchema = lazyZodSchema(() =>
  z
    .object({
      error_class: errorClassSchema,
      agent_kind: agentKindSchema,
      nth_repo_added: nthRepoAddedSchema
    })
    .strict()
)
