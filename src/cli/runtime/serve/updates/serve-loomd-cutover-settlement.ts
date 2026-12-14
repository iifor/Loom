/** Ends a cutover on one proven slot. Collection is never run here: the generation that serves next owns it. */
import type { LoomdPendingActivationIntent } from '../../../../shared/remote-runtime/serve-supervisor/loomd-supervised-update-handoff'
import type { LoomdActivationLockControl } from '../../../../main/managed-server/activation/loomd-activation-lock'
import type {
  LoomdActivationRecord,
  LoomdBaseIdentity,
  LoomdStateSnapshot
} from '../../../../main/managed-server/activation/loomd-activation-record'
import type { LoomdActivateTransaction } from '../../../../main/managed-server/activation/loomd-activation-transaction'
import type {
  LoomdSlotIdentity,
  LoomdSlotOptions
} from '../../../../main/managed-server/activation/loomd-recovery-slot'
import {
  putTransactionIncumbentBack,
  withActivatedVersion,
  withLoomdActivationCandidateReady,
  writeLoomdActivationRecord,
  writeLoomdActivationTransaction
} from '../../../../main/managed-server/loomd-serve-update-runtime'
import { supervisedLoomdRecoveryOptions } from './serve-loomd-recovery-options'
import {
  clearLoomdUpdateFailureNotice,
  writeLoomdUpdateFailureNotice
} from './serve-loomd-pending-intent'

/** Retiring slots and runtimes is queued for the serving generation, which re-reads every pin when it runs. */
export type LoomdSettlementMaintenance = {
  transactionId: string
  settled: 'activated' | 'rolled-back'
  candidateVersion: string
}

export function loomdSettlementMaintenance(
  transaction: Pick<LoomdActivateTransaction, 'transactionId' | 'candidateVersion'>,
  settled: LoomdSettlementMaintenance['settled']
): LoomdSettlementMaintenance {
  const { transactionId, candidateVersion } = transaction
  return { transactionId, settled, candidateVersion }
}

/** Journal first, then the record: a crash between the two is finished by recovery, never undone. */
export async function commitActivatedLoomdSlot(options: {
  slotOpts: LoomdSlotOptions
  userDataPath: string
  intent: LoomdPendingActivationIntent
  recordBefore: LoomdActivationRecord
  snapshot: LoomdStateSnapshot | null
  transaction: LoomdActivateTransaction
  /** The base build a first cutover replaces; boot rollback returns to it only against this identity. */
  previousBase: LoomdBaseIdentity | undefined
}): Promise<void> {
  const now = new Date()
  const recordAfter = withActivatedVersion(
    options.recordBefore,
    options.intent.candidateVersion,
    options.snapshot,
    now,
    options.intent.candidateAppVersion,
    options.previousBase
  )
  await writeLoomdActivationTransaction(
    options.slotOpts,
    withLoomdActivationCandidateReady(options.transaction, recordAfter, now)
  )
  await writeLoomdActivationRecord(options.slotOpts, recordAfter)
  // A notice from an earlier attempt at this version would contradict the commit.
  await clearLoomdUpdateFailureNotice(options.userDataPath).catch(() => undefined)
}

/**
 * The candidate never committed, so the snapshot is put back over anything it wrote, under the
 * profile's exclusive admission. If another owner is live or the restore cannot be done, fence,
 * journal and snapshot stay and nothing is started.
 */
export async function settleUnactivatedLoomdCandidate(options: {
  slotOpts: LoomdSlotOptions
  userDataPath: string
  intent: LoomdPendingActivationIntent
  transaction: LoomdActivateTransaction
  incumbent: LoomdSlotIdentity
  /** False while the candidate was never spawned, so there is no state to compare. */
  launched: boolean
  lock: LoomdActivationLockControl
  why: string
}): Promise<{ restored: true } | { restored: false; reason: string }> {
  const { intent, transaction } = options
  const failure = await putTransactionIncumbentBack(
    supervisedLoomdRecoveryOptions({ ...options.slotOpts, userDataPath: options.userDataPath }),
    options.lock,
    {
      transactionStartedAt: transaction.startedAt,
      launchedVersion: options.launched ? intent.candidateVersion : null,
      incumbent: options.incumbent,
      restoreState: options.launched ? transaction.snapshot : null,
      candidateProcess: transaction.candidateProcess
    },
    // This run saw only its own child exit; whether anything else owns the profile is probed afresh.
    false
  )
  const reason = failure
    ? `Update to ${intent.candidateAppVersion} failed (${options.why}) and candidate slot ` +
      `${intent.candidateVersion} is stopped, but the previous build was not restored: ${failure} ` +
      `The activation fence, journal and snapshot ${transaction.snapshot.dirName} are retained.`
    : `Update to ${intent.candidateAppVersion} failed and was rolled back to ${intent.fromVersion}: ${options.why}`
  await writeLoomdUpdateFailureNotice(options.userDataPath, intent.candidateAppVersion, reason)
  return failure ? { restored: false, reason } : { restored: true }
}
