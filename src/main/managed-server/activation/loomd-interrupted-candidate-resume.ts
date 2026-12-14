/** Resume through the original readiness gate before undoing: the candidate may already serve changed state, and stopping it could require operator consent before anything can serve again. */
import type { ServeReadiness } from '../../server/serve-readiness'
import { withActivatedVersion } from './loomd-activation-record'
import { writeLoomdActivationRecord } from './loomd-activation-record-store'
import type { LoomdActivateTransaction } from './loomd-activation-transaction'
import { writeLoomdActivationTransaction } from './loomd-activation-transaction-store'
import { withLoomdActivationCandidateReady } from './loomd-activation-transaction-transitions'
import { LoomdActiveReadinessError } from './loomd-active-readiness'
import { loomdLivenessProvenExited } from '../install/loomd-remote-launch'
import {
  LOOMD_RECOVERY_CHANGED_STATE_CODE,
  type LoomdManagedRefusal
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import {
  ensureLoomdSlotServing,
  loomdSlotDir,
  resolveLoomdSlotIdentity,
  slotLiveness
} from './loomd-recovery-slot'
import type { LoomdIncumbentRecoveryOptions } from './loomd-incumbent-recovery'
import { isLoomdLaunchFailure } from './loomd-launch-failure'

/** Under the held fence, return null (or the candidate's launch failure) for undo; a refusal leaves the host untouched for an operator. */
export async function resumeInterruptedLoomdCandidate(
  options: LoomdIncumbentRecoveryOptions,
  transaction: LoomdActivateTransaction
): Promise<ServeReadiness | LoomdManagedRefusal | { launchFailure: Error } | null> {
  const snapshotState = transaction.snapshot.state
  const incumbent = transaction.recordBefore.active
  if (
    transaction.phase !== 'snapshot-captured' ||
    snapshotState === 'pending' ||
    // A serving incumbent holds the port and instance lock; undo keeps it.
    (incumbent !== null &&
      !loomdLivenessProvenExited(await slotLiveness(options, loomdSlotDir(options, incumbent))))
  ) {
    return null
  }
  const candidate = await resolveLoomdSlotIdentity(options, transaction.candidateVersion)
  const candidateLiveness = await slotLiveness(options, candidate.remoteDir)
  // Old journals lack candidate app version, so commit would drop downgrade protection; undo a possibly serving candidate only with consent.
  if (transaction.candidateAppVersion === undefined) {
    if (loomdLivenessProvenExited(candidateLiveness) || options.acceptChangedState) {
      return null
    }
    if (candidateLiveness === 'UNKNOWN') {
      throw new Error(`Could not tell whether loomd ${transaction.candidateVersion} is running.`)
    }
    return {
      outcome: 'refused',
      verdict: 'live',
      code: LOOMD_RECOVERY_CHANGED_STATE_CODE,
      reason:
        `An older Loom left version ${transaction.candidateVersion} running without finishing ` +
        'its update, and did not record which app started it, so it was neither committed nor ' +
        'stopped. Recover to stop it, restore the prelaunch snapshot and restart the previous ' +
        'build; what it changed is discarded.'
    }
  }
  // Undo must rule out an unprovable candidate before starting another slot.
  if (candidateLiveness === 'UNKNOWN') {
    return null
  }
  let readiness: ServeReadiness
  try {
    readiness = await ensureLoomdSlotServing(options, candidate)
  } catch (error) {
    // Only candidate evidence permits undo; unanswered hosts retain the fence.
    if (error instanceof LoomdActiveReadinessError && error.verdict !== 'unverifiable') {
      // Undo still follows; the failed candidate launch is a failed run all the same.
      return isLoomdLaunchFailure(error) ? { launchFailure: error } : null
    }
    throw error
  }
  const now = new Date()
  const recordAfter = withActivatedVersion(
    transaction.recordBefore,
    transaction.candidateVersion,
    snapshotState === 'captured'
      ? {
          dirName: transaction.snapshot.dirName,
          takenBeforeVersion: transaction.candidateVersion,
          readableByVersion: incumbent,
          takenAt: transaction.startedAt
        }
      : null,
    now,
    transaction.candidateAppVersion ?? undefined
  )
  await writeLoomdActivationTransaction(
    options,
    withLoomdActivationCandidateReady(transaction, recordAfter, now)
  )
  await writeLoomdActivationRecord(options, recordAfter)
  return readiness
}
