import type { LoomdActivationRecord } from './loomd-activation-record'
import { LOOMD_ACTIVATION_TRANSACTION_SCHEMA_VERSION } from './loomd-activation-transaction-schema'
import type { LoomdCandidateProcess } from './loomd-foreground-candidate-process'
import type {
  LoomdActivateTransaction,
  LoomdRollbackTransaction
} from './loomd-activation-transaction'

export function createLoomdActivationTransaction(options: {
  transactionId: string
  candidateVersion: string
  appVersion?: string
  recordBefore: LoomdActivationRecord
  snapshotDirName: string
  now: Date
}): LoomdActivateTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: LOOMD_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'activate',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    candidateVersion: options.candidateVersion,
    candidateAppVersion: options.appVersion ?? null,
    recordBefore: options.recordBefore,
    recordAfter: null,
    snapshot: { dirName: options.snapshotDirName, state: 'pending' }
  }
}

export function withLoomdActivationIncumbentStopped(
  transaction: LoomdActivateTransaction,
  now: Date
): LoomdActivateTransaction {
  return {
    ...transaction,
    phase: 'incumbent-stopped',
    updatedAt: now.toISOString()
  }
}

export function withLoomdActivationSnapshot(
  transaction: LoomdActivateTransaction,
  state: 'captured' | 'empty',
  now: Date
): LoomdActivateTransaction {
  return {
    ...transaction,
    phase: 'snapshot-captured',
    updatedAt: now.toISOString(),
    snapshot: { dirName: transaction.snapshot.dirName, state }
  }
}

export function withLoomdActivationCandidateProcess(
  transaction: LoomdActivateTransaction,
  candidateProcess: LoomdCandidateProcess,
  now: Date
): LoomdActivateTransaction {
  return { ...transaction, updatedAt: now.toISOString(), candidateProcess }
}

export function withLoomdActivationCandidateReady(
  transaction: LoomdActivateTransaction,
  recordAfter: LoomdActivationRecord,
  now: Date
): LoomdActivateTransaction {
  return {
    ...transaction,
    phase: 'candidate-ready',
    updatedAt: now.toISOString(),
    recordAfter
  }
}

export function createLoomdRollbackTransaction(options: {
  transactionId: string
  incumbentVersion: string
  targetVersion: string
  recordBefore: LoomdActivationRecord
  recordAfter: LoomdActivationRecord
  rescueDirName: string
  now: Date
}): LoomdRollbackTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: LOOMD_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'rollback',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    incumbentVersion: options.incumbentVersion,
    targetVersion: options.targetVersion,
    recordBefore: options.recordBefore,
    recordAfter: options.recordAfter,
    rescue: { dirName: options.rescueDirName, state: 'pending' }
  }
}

export function withLoomdRollbackPhase(
  { stopRequest: _stopRequest, ...transaction }: LoomdRollbackTransaction,
  phase: 'incumbent-stopped' | 'rollback-state-restored' | 'target-ready',
  now: Date
): LoomdRollbackTransaction {
  return { ...transaction, phase, updatedAt: now.toISOString() }
}

export function withLoomdRollbackRescue(
  transaction: LoomdRollbackTransaction,
  state: 'captured' | 'empty',
  now: Date
): LoomdRollbackTransaction {
  return {
    ...transaction,
    phase: 'rescue-captured',
    updatedAt: now.toISOString(),
    rescue: { dirName: transaction.rescue.dirName, state }
  }
}
