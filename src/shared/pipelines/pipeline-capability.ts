// What a script or skill declares to take part in a pipeline, and what a run of it reports back.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PIPELINE_CAPABILITY_FILE = 'capability.json'
export const PIPELINE_CAPABILITY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
export const PIPELINE_ITEMS_MAX = 2_000

const ShortText = lazyZodSchema(() => z.string().trim().min(1).max(200))

const Command = lazyZodSchema(() => z.array(z.string().min(1).max(4_096)).min(1).max(64))

export const PipelineCapabilityManifest = lazyZodSchema(() =>
  z
    .object({
      id: z.string().regex(PIPELINE_CAPABILITY_ID, 'Use lowercase letters, digits and dashes.'),
      name: ShortText,
      description: z.string().trim().max(1_000).optional(),
      kind: z.enum(['script', 'skill']),
      stages: z.array(z.enum(['collect', 'deliver', 'release'])).min(1),
      effect: z.enum(['read', 'workspace', 'live']),
      /** Program and arguments, run without a shell from the capability's own folder. */
      command: Command.optional(),
      /** Puts back what `command` last put live; run the same way. */
      rollback: Command.optional(),
      /** Says what is live now; it only reads. */
      current: Command.optional(),
      /** Makes what `command` puts live, once, and opens it as a preview nobody else sees. */
      prepare: Command.optional(),
      /** Clears away what `prepare` left, finished or not; runs again if it fails. */
      discard: Command.optional(),
      /** Names only; values never belong in this file. */
      credentials: z
        .array(z.string().regex(/^[A-Z][A-Z0-9_]*$/))
        .max(32)
        .default([]),
      params: z
        .array(
          z.object({
            name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
            label: ShortText.optional(),
            required: z.boolean().default(false)
          })
        )
        .max(32)
        .default([]),
      timeoutSeconds: z.number().int().min(1).max(3_600).default(120)
    })
    .refine(({ prepare, discard }) => !prepare || discard, {
      path: ['discard'],
      message: 'is needed together with "prepare".'
    })
)
export type PipelineCapabilityManifest = z.infer<typeof PipelineCapabilityManifest>

/** One capability folder as listed: `error` when its manifest can't be used. */
export type PipelineCapability = {
  folder: string
  manifest: PipelineCapabilityManifest | null
  error: string | null
  /** Digest of every file in the folder; trust is for exactly this content. */
  hash: string | null
  trusted: boolean
  /** Which of the credentials it names have a value saved on this host. */
  savedCredentials: string[]
}

export const PipelineMaterialInput = lazyZodSchema(() =>
  z.object({
    id: z.string().trim().min(1).max(500),
    title: z.string().trim().max(500).optional(),
    text: z.string().trim().min(1).max(100_000),
    url: z.string().trim().max(2_000).optional(),
    author: z.string().trim().max(200).optional(),
    createdAt: z.string().trim().max(100).optional()
  })
)
export type PipelineMaterialInput = z.infer<typeof PipelineMaterialInput>

export const PipelineCollectOutput = lazyZodSchema(() =>
  z.object({
    status: z.enum(['ok', 'failed', 'needs_owner']),
    summary: z.string().trim().max(4_000).default(''),
    items: z.array(PipelineMaterialInput).max(PIPELINE_ITEMS_MAX).default([])
  })
)
export type PipelineCollectOutput = z.infer<typeof PipelineCollectOutput>
