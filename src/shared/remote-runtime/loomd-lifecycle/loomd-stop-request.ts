/** Stop files reach only the watching loomd; signals from stale PID records could stop an unrelated reused process. */
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { openEnum } from '../../validation/zod-salvage'

/** Plain request in the slot directory: the same graceful stop as SIGTERM. */
export const LOOMD_STOP_REQUEST_FILENAME = '.loomd-stop-request'
/** Prefix of an instance-bound request in the data root; older listeners never match it. */
export const LOOMD_MANAGED_STOP_REQUEST_PREFIX = '.loomd-managed-stop-request'
export const LOOMD_MANAGED_STOP_REQUEST_MAX_BYTES = 32 * 1024
export const LOOMD_STOP_RECEIPTS_DIRNAME = 'loomd-stop-receipts'
export const LOOMD_COMPLETE_MANAGED_STOP_FLAG = '--complete-managed-stop'
/** Names a staged request file instead of inline JSON; Windows hosts never put the JSON on argv. */
export const LOOMD_MANAGED_STOP_REQUEST_FILE_FLAG = '--request-file'

/** One loomd process: its PID, start time, and the instance lock record it published. */
export const LoomdManagedStopInstanceSchema = lazyZodSchema(() =>
  z.object({
    pid: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    startedAtMs: z.number().finite().nonnegative().nullable(),
    /** Linux only, copied from the lock; older clients omit it and older slots drop it. */
    linuxStartTicks: z.string().regex(/^\d+$/).max(32).optional().catch(undefined),
    bootId: z.string().min(1).max(255).optional().catch(undefined),
    nonce: z.string().min(1).max(255),
    lockPath: z.string().min(1).max(4096)
  })
)

// A distinct version prevents an older reader from dropping the fence when it recovers a request.
export const LoomdManagedStopRequestSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.union([z.literal(1), z.literal(2)]),
      transactionId: z.uuid(),
      version: z.string().min(1).max(255),
      runtimeId: z.string().min(1).max(255),
      instance: LoomdManagedStopInstanceSchema,
      /** Host-clock expiry of the census admission fence owned by this transaction. */
      admissionDeadline: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
      /** Best effort: also retire the terminal daemon if it is provably idle. Never blocks the stop. */
      retireIdleDaemon: z.literal(true).optional()
    })
    .refine(
      (request) => (request.schemaVersion === 2) === (request.admissionDeadline !== undefined)
    )
)

export type LoomdManagedStopInstance = z.infer<typeof LoomdManagedStopInstanceSchema>
export type LoomdManagedStopRequest = z.infer<typeof LoomdManagedStopRequestSchema>

/** Equality key for a request; omits the incarnation, which an older client recovering it drops. */
export function loomdManagedStopRequestKey(request: LoomdManagedStopRequest): string {
  const { instance, ...rest } = LoomdManagedStopRequestSchema.parse(request)
  const { linuxStartTicks: _ticks, bootId: _bootId, ...bound } = instance
  return JSON.stringify({ ...rest, instance: bound })
}
/** What a stopping loomd must match before a managed request may stop it. */
export type LoomdManagedStopContext = Omit<
  LoomdManagedStopRequest,
  'schemaVersion' | 'transactionId' | 'admissionDeadline'
>

const STOP_VERDICTS = ['live', 'unverifiable', 'exited'] as const
const RETIREMENT_VERDICTS = ['retired', 'live', 'unverifiable'] as const

/** The execution host's verdict; `exited` only on proof, never on silence. */
export const LoomdManagedStopVerdictSchema = lazyZodSchema(() => z.enum(STOP_VERDICTS))

/** `retired` only when the daemon accepted; a busy daemon stays up and keeps its terminals. */
export const LoomdDaemonRetirementVerdictSchema = lazyZodSchema(() => z.enum(RETIREMENT_VERDICTS))

// Read by clients older than the slot that printed them: unknown fields and arms degrade.
export const LoomdManagedStopCompletionSchema = lazyZodSchema(() =>
  z.object({
    ...LoomdManagedStopRequestSchema.shape,
    kind: z.literal('loomd_managed_stop_completion'),
    verdict: openEnum(STOP_VERDICTS, 'unverifiable'),
    receiptPersisted: z.boolean(),
    /** For a request that asked to retire the daemon, the outcome its receipt recorded. */
    retirement: openEnum(RETIREMENT_VERDICTS, 'unverifiable').optional()
  })
)

/** What the stopping loomd observed about its daemon, written before it exits. */
export const LoomdDaemonRetirementRecordSchema = lazyZodSchema(() =>
  z.strictObject({
    schemaVersion: z.literal(1),
    kind: z.literal('loomd_managed_stop_retirement'),
    request: LoomdManagedStopRequestSchema,
    retirement: LoomdDaemonRetirementVerdictSchema,
    liveSessions: z.number().int().nonnegative().nullable(),
    reason: z.string().max(4096).nullable()
  })
)

export const LoomdCompletedStopReceiptSchema = lazyZodSchema(() =>
  z.strictObject({
    schemaVersion: z.literal(1),
    kind: z.literal('loomd_managed_stop_completed'),
    request: LoomdManagedStopRequestSchema,
    exitedAt: z.iso.datetime({ offset: true }),
    /** Present only when the request asked to retire the daemon. */
    retirement: LoomdDaemonRetirementVerdictSchema.optional()
  })
)

export type LoomdManagedStopVerdict = z.infer<typeof LoomdManagedStopVerdictSchema>
export type LoomdManagedStopCompletion = z.infer<typeof LoomdManagedStopCompletionSchema>
export type LoomdCompletedStopReceipt = z.infer<typeof LoomdCompletedStopReceiptSchema>
export type LoomdDaemonRetirementVerdict = z.infer<typeof LoomdDaemonRetirementVerdictSchema>
export type LoomdDaemonRetirementRecord = z.infer<typeof LoomdDaemonRetirementRecordSchema>

export const LOOMD_CANCEL_MANAGED_STOP_FLAG = '--cancel-managed-stop'
/** Readiness `health.stopRequests`: this build consumes stop files and both commands above. */
export const LOOMD_STOP_REQUESTS_CAPABILITY = 1

/** Exclusive per-transaction creation ensures only loomd dispatch or client cancellation can win. */
export const LoomdManagedStopDecisionSchema = lazyZodSchema(() =>
  z.strictObject({
    schemaVersion: z.literal(1),
    kind: z.literal('loomd_managed_stop_decision'),
    request: LoomdManagedStopRequestSchema,
    decision: z.enum(['dispatched', 'canceled'])
  })
)

/** `dispatched` means loomd already acted on the request; the caller must await its exit. */
export const LoomdManagedStopCancellationSchema = lazyZodSchema(() =>
  z.object({
    ...LoomdManagedStopRequestSchema.shape,
    kind: z.literal('loomd_managed_stop_cancellation'),
    // Unknown degrades to `dispatched`: the caller then awaits exit rather than assume a cancel.
    outcome: openEnum(['canceled', 'dispatched'], 'dispatched')
  })
)

export type LoomdManagedStopDecision = z.infer<typeof LoomdManagedStopDecisionSchema>
export type LoomdManagedStopCancellation = z.infer<typeof LoomdManagedStopCancellationSchema>
