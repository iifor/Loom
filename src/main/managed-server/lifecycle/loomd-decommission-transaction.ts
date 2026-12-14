// Only process-exited may commit; dispatched phases nest under prepared for released readers.
import {
  serializeLoomdActivationRecord,
  withDeactivatedVersion,
  withDeactivatedVersionCommitted,
  type LoomdActivationRecord
} from '../activation/loomd-activation-record'
import { LOOMD_ACTIVATION_TRANSACTION_SCHEMA_VERSION } from '../activation/loomd-activation-transaction-schema'
import type { LoomdManagedStopRequest } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'

export type LoomdDecommissionTransaction = {
  schemaVersion: typeof LOOMD_ACTIVATION_TRANSACTION_SCHEMA_VERSION
  transactionId: string
  operation: 'decommission'
  phase: 'prepared' | 'stop-dispatched' | 'process-exited'
  startedAt: string
  updatedAt: string
  activeVersion: string
  recordBefore: LoomdActivationRecord
  recordAfter: LoomdActivationRecord
  request: LoomdManagedStopRequest | null
}

/** Released desktops drop this field. */
type LoomdDecommissionDispatch = {
  phase: 'stop-dispatched' | 'process-exited'
  request: LoomdManagedStopRequest
}

type LoomdDecommissionJournal = Omit<LoomdDecommissionTransaction, 'phase' | 'request'> & {
  phase: 'prepared'
  request: null
  dispatched?: LoomdDecommissionDispatch
}

export type LoomdDecommissionRecoveryPlan =
  | { action: 'confirm-decommissioned'; version: string; record: LoomdActivationRecord | null }
  /** Completion or cancellation must settle a possibly delivered request. */
  | { action: 'resume-stop'; request: LoomdManagedStopRequest; record: LoomdActivationRecord }
  | { action: 'keep-serving'; version: string }

export function createLoomdDecommissionTransaction(options: {
  transactionId: string
  recordBefore: LoomdActivationRecord & { active: string }
  now: Date
}): LoomdDecommissionTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: LOOMD_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'decommission',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    activeVersion: options.recordBefore.active,
    recordBefore: options.recordBefore,
    recordAfter: withDeactivatedVersion(options.recordBefore),
    request: null
  }
}

export function withLoomdDecommissionStopDispatched(
  transaction: LoomdDecommissionTransaction,
  request: LoomdManagedStopRequest,
  now: Date
): LoomdDecommissionTransaction {
  return { ...transaction, phase: 'stop-dispatched', updatedAt: now.toISOString(), request }
}

export function withLoomdDecommissionProcessExited(
  transaction: LoomdDecommissionTransaction,
  now: Date
): LoomdDecommissionTransaction {
  return { ...transaction, phase: 'process-exited', updatedAt: now.toISOString() }
}

/** Keep top-level prepared so released readers relaunch the recorded build instead of downgrading.
 * Their parser drops dispatched; their completed-stop path loses activeAppVersion protection. */
export function loomdDecommissionJournal(
  transaction: LoomdDecommissionTransaction
): LoomdDecommissionJournal {
  const { phase, request, ...rest } = transaction
  return phase === 'prepared' || !request
    ? { ...rest, phase: 'prepared', request: null }
    : { ...rest, phase: 'prepared', request: null, dispatched: { phase, request } }
}

export function loomdDecommissionTransactionDefect(
  transaction: LoomdDecommissionTransaction
): string | null {
  if (transaction.recordBefore.active !== transaction.activeVersion) {
    return 'decommission version does not match recordBefore'
  }
  if (
    serializeLoomdActivationRecord(transaction.recordAfter) !==
    serializeLoomdActivationRecord(withDeactivatedVersion(transaction.recordBefore))
  ) {
    return 'recordAfter is not the deactivated recordBefore'
  }
  if (transaction.request && transaction.request.version !== transaction.activeVersion) {
    return 'stop request names another version'
  }
  return null
}

export function planLoomdDecommissionRecovery(
  transaction: LoomdDecommissionTransaction,
  committed: boolean
): LoomdDecommissionRecoveryPlan {
  if (committed) {
    return { action: 'confirm-decommissioned', version: transaction.activeVersion, record: null }
  }
  if (transaction.phase === 'process-exited') {
    return {
      action: 'confirm-decommissioned',
      version: transaction.activeVersion,
      record: committedLoomdDecommissionRecord(transaction)
    }
  }
  if (transaction.phase === 'stop-dispatched' && transaction.request) {
    return {
      action: 'resume-stop',
      request: transaction.request,
      record: committedLoomdDecommissionRecord(transaction)
    }
  }
  return { action: 'keep-serving', version: transaction.activeVersion }
}

/** Preserve advisory fields alongside the journaled recordAfter. */
export function committedLoomdDecommissionRecord(
  transaction: LoomdDecommissionTransaction
): LoomdActivationRecord {
  return withDeactivatedVersionCommitted(transaction.recordBefore)
}
