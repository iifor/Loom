import { lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { z } from 'zod'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'
import {
  LOOMD_STOP_RECEIPTS_DIRNAME,
  LoomdCompletedStopReceiptSchema,
  LoomdManagedStopRequestSchema,
  LoomdDaemonRetirementRecordSchema,
  loomdManagedStopRequestKey,
  type LoomdCompletedStopReceipt,
  type LoomdDaemonRetirementRecord,
  type LoomdManagedStopRequest
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'

const RECEIPT_MAX_BYTES = 64 * 1024

type ReceiptKind = 'completed' | 'retirement' | 'decision'

export function loomdStopReceiptPath(request: LoomdManagedStopRequest, kind: ReceiptKind): string {
  const { transactionId, instance } = LoomdManagedStopRequestSchema.parse(request)
  const suffix = kind === 'completed' ? '' : `.${kind}`
  return join(
    dirname(instance.lockPath),
    LOOMD_STOP_RECEIPTS_DIRNAME,
    `${transactionId}${suffix}.json`
  )
}

/** Absent returns null; mismatched request receipts throw. */
export function readLoomdStopReceipt<T extends { request: LoomdManagedStopRequest }>(
  request: LoomdManagedStopRequest,
  kind: ReceiptKind,
  schema: z.ZodType<T>
): T | null {
  const path = loomdStopReceiptPath(request, kind)
  try {
    if (!lstatSync(path).isFile()) {
      throw new Error('loomd_stop_receipt_unverifiable')
    }
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return null
    }
    throw error
  }
  const receipt = schema.parse(
    JSON.parse(readNodeFileSyncWithinLimit(path, RECEIPT_MAX_BYTES).buffer.toString('utf8'))
  )
  if (loomdManagedStopRequestKey(receipt.request) !== loomdManagedStopRequestKey(request)) {
    throw new Error('loomd_stop_receipt_mismatch')
  }
  return receipt
}

function writeReceipt(request: LoomdManagedStopRequest, kind: ReceiptKind, receipt: unknown): void {
  if (!writeDurableSecureJsonFile(loomdStopReceiptPath(request, kind), receipt)) {
    throw new Error('loomd_stop_receipt_permissions_unconfirmed')
  }
}

export function readLoomdCompletedStopReceipt(
  request: LoomdManagedStopRequest
): LoomdCompletedStopReceipt | null {
  return readLoomdStopReceipt(request, 'completed', LoomdCompletedStopReceiptSchema)
}

/** Persist only after proven exit and fsync even existing receipts.
 * Missing retirement records remain unverifiable. */
export function persistLoomdCompletedStopReceipt(
  request: LoomdManagedStopRequest,
  exitedAt: Date
): LoomdCompletedStopReceipt {
  const parsed = LoomdManagedStopRequestSchema.parse(request)
  const retirement = parsed.retireIdleDaemon
    ? (readLoomdDaemonRetirementRecord(parsed)?.retirement ?? 'unverifiable')
    : undefined
  const receipt = readLoomdCompletedStopReceipt(parsed) ?? {
    schemaVersion: 1 as const,
    kind: 'loomd_managed_stop_completed' as const,
    request: parsed,
    exitedAt: exitedAt.toISOString(),
    ...(retirement ? { retirement } : {})
  }
  writeReceipt(parsed, 'completed', receipt)
  return receipt
}

export function readLoomdDaemonRetirementRecord(
  request: LoomdManagedStopRequest
): LoomdDaemonRetirementRecord | null {
  return readLoomdStopReceipt(request, 'retirement', LoomdDaemonRetirementRecordSchema)
}

export function persistLoomdDaemonRetirementRecord(
  request: LoomdManagedStopRequest,
  outcome: Pick<LoomdDaemonRetirementRecord, 'retirement' | 'liveSessions' | 'reason'>
): void {
  writeReceipt(request, 'retirement', {
    schemaVersion: 1,
    kind: 'loomd_managed_stop_retirement',
    request: LoomdManagedStopRequestSchema.parse(request),
    // Name fields explicitly; extra in-process fields would fail the strict schema.
    retirement: outcome.retirement,
    liveSessions: outcome.liveSessions,
    reason: outcome.reason
  })
}
