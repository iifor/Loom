import { loomdRemoteBaseDir } from '../install/loomd-remote-windows-node'
import { randomUUID } from 'node:crypto'
import type { LoomdRollbackOptions, LoomdRollbackResult } from '../install/loomd-remote-rollback'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import { withRolledBackVersion } from '../activation/loomd-activation-record'
import { writeLoomdActivationRecord } from '../activation/loomd-activation-record-store'
import { launchAndJudgeLoomdSlot } from '../activation/loomd-candidate-launch-verdict'
import { assessLoomdRollback } from './loomd-rollback-safety'
import { LOOMD_LOG_FILENAME } from '../install/loomd-remote-host-support'
import {
  captureLoomdStateSnapshotCommand,
  loomdRollbackRescueDirName,
  parseLoomdSnapshotCapture,
  parseLoomdSnapshotPresence,
  parseLoomdSnapshotRestore,
  probeLoomdStateSnapshotCommand,
  restoreLoomdStateSnapshotCommand
} from '../host-state/loomd-state-snapshot'
import {
  newestStateMtimeCommand,
  parseNewestStateMtimeSeconds
} from '../host-state/loomd-state-newest-mtime'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import type { LoomdActivationLockControl } from '../activation/loomd-activation-lock'
import {
  rollbackStartingState,
  type LoomdRollbackTransaction
} from '../activation/loomd-activation-transaction'
import {
  createLoomdRollbackTransaction,
  withLoomdRollbackPhase,
  withLoomdRollbackRescue
} from '../activation/loomd-activation-transaction-transitions'
import { writeLoomdActivationTransaction } from '../activation/loomd-activation-transaction-store'
import {
  ROLLBACK_STALE_COUNT,
  rollbackLiveChatRefusal,
  rollbackRecountRefusal
} from './loomd-rollback-admission'
import { createLoomdManagedStopRequest } from './loomd-managed-remote-stop'
import { runFencedStop } from '../activation/loomd-fenced-stop'
import { execLoomdRemoteOr, withoutAbortSignal } from '../install/loomd-remote-runtime-control'
import { execLoomdStateMutationOr } from '../host-state/loomd-state-mutation-exec'
import {
  loomdSlotDir,
  resolveLoomdSlotIdentity,
  type LoomdSlotIdentity
} from '../activation/loomd-recovery-slot'
import { loomdSnapshotPath } from '../activation/loomd-incumbent-recovery'
import {
  putTransactionIncumbentBack,
  restoreAfterRejectedCandidate
} from '../activation/loomd-transaction-incumbent'
import {
  readLoomdRollbackBarrierTarget,
  rollbackBarrierRefusal,
  stopIncumbentBehindTerminalBarrier
} from './loomd-rollback-terminal-barrier'
import { withLoomdLogTail } from '../install/loomd-remote-log-tail'
import { errorMessage } from '../../../shared/errors/error-message'

async function stateWritesSinceActivation(options: LoomdRollbackOptions): Promise<boolean | null> {
  const activatedAtSeconds = Math.floor(Date.parse(options.record.activatedAt ?? '') / 1000)
  if (!Number.isFinite(activatedAtSeconds)) {
    return null
  }
  const newest = parseNewestStateMtimeSeconds(
    await execLoomdRemoteOr(
      options,
      newestStateMtimeCommand(
        options.host,
        options.userDataDir,
        loomdRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  return newest === null ? null : newest >= activatedAtSeconds
}

export async function rollbackLoomdLocked(
  options: LoomdRollbackOptions,
  lock: LoomdActivationLockControl
): Promise<LoomdRollbackResult> {
  const liveChats = rollbackLiveChatRefusal(options.census)
  if (liveChats) {
    return liveChats
  }
  const now = options.now ?? ((): Date => new Date())
  const snapshot = options.record.snapshot
  const presence = snapshot
    ? parseLoomdSnapshotPresence(
        await execLoomdRemoteOr(
          options,
          probeLoomdStateSnapshotCommand(
            options.host,
            loomdSnapshotPath(options, snapshot.dirName),
            loomdRemoteBaseDir(options.host, options.remoteHome)
          )
        )
      )
    : 'absent'
  const safety = assessLoomdRollback({
    record: options.record,
    snapshotPresent: presence === 'unverifiable' ? null : presence === 'present',
    census: options.census,
    targetDaemonProtocol: options.targetDaemonProtocol,
    stateWritesSinceActivation: await stateWritesSinceActivation(options)
  })
  if (safety.safety === 'unsafe') {
    return { outcome: 'refused', code: safety.code, reason: safety.reason }
  }
  if (!snapshot || !options.record.active) {
    return {
      outcome: 'refused',
      code: 'loomd_rollback_no_active',
      reason: 'No loomd version is active on this host, so there is nothing to roll back from.'
    }
  }
  let incumbent: LoomdSlotIdentity
  try {
    incumbent = await resolveLoomdSlotIdentity(options, options.record.active)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return {
      outcome: 'refused',
      code: 'loomd_rollback_active_identity_unverifiable',
      reason: `The active loomd identity could not be verified: ${errorMessage(error)} Nothing was changed.`
    }
  }

  const barrierTarget = await readLoomdRollbackBarrierTarget(options, incumbent.version)
  if (barrierTarget.state === 'refused') {
    return { outcome: 'refused', code: barrierTarget.code, reason: barrierTarget.reason }
  }
  const startedAt = now()
  let transaction: LoomdRollbackTransaction = createLoomdRollbackTransaction({
    transactionId: randomUUID(),
    incumbentVersion: incumbent.version,
    targetVersion: safety.target,
    recordBefore: options.record,
    recordAfter: withRolledBackVersion(options.record, startedAt),
    rescueDirName: loomdRollbackRescueDirName(incumbent.version, startedAt.getTime()),
    now: startedAt
  })
  const fenced = await runFencedStop({
    admissionFenceId: barrierTarget.fencedManagedStop ? transaction.transactionId : undefined,
    recountCensus: options.recountCensus,
    releaseIncumbentAdmission: options.releaseIncumbentAdmission,
    now: () => now().getTime(),
    refuse: (census) => rollbackRecountRefusal(census, barrierTarget.fencedManagedStop),
    prepare: (deadline) => {
      if (deadline !== undefined) {
        lock.retainOnError()
        transaction = {
          ...transaction,
          stopRequest: createLoomdManagedStopRequest(
            barrierTarget.context,
            transaction.transactionId,
            deadline
          )
        }
      }
      return writeLoomdActivationTransaction(options, transaction)
    },
    stale: () => ROLLBACK_STALE_COUNT,
    stop: (stillFenced) => {
      lock.retainOnError()
      // Cancellation after mutation could strand a stopped host; finish or recover instead.
      options = withoutAbortSignal(options)
      // Pre-lock census can go stale; the fenced stop supplies the terminal-safety proof.
      return stopIncumbentBehindTerminalBarrier(
        options,
        transaction.stopRequest ??
          createLoomdManagedStopRequest(barrierTarget.context, transaction.transactionId),
        stillFenced
      )
    },
    // Withdrawn stops leave the incumbent serving and needing admission reopened.
    stopMayHaveBeenSent: (barrier) => barrier.state !== 'withdrawn'
  })
  if ('refused' in fenced) {
    return fenced.refused
  }
  const blocked = rollbackBarrierRefusal(fenced.stopped)
  if (blocked) {
    if (blocked.retainFence) {
      lock.retain()
    }
    const recovered = blocked.restartIncumbent
      ? ` ${await putIncumbentBack(options, lock, transaction, incumbent)}`
      : ''
    return { outcome: blocked.outcome, code: blocked.code, reason: blocked.reason + recovered }
  }
  transaction = withLoomdRollbackPhase(transaction, 'incumbent-stopped', now())
  await writeLoomdActivationTransaction(options, transaction)

  const rescue = parseLoomdSnapshotCapture(
    await execLoomdStateMutationOr(
      options,
      captureLoomdStateSnapshotCommand(
        options.host,
        options.userDataDir,
        loomdSnapshotPath(options, transaction.rescue.dirName),
        loomdRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  if (rescue === 'failed') {
    const recovered = await putIncumbentBack(options, lock, transaction, incumbent)
    return {
      outcome: 'failed',
      code: 'loomd_rollback_rescue_snapshot_failed',
      reason:
        'The current state could not be preserved in a rescue snapshot, so the data root was ' +
        `not replaced. ${recovered}`
    }
  }
  transaction = withLoomdRollbackRescue(transaction, rescue, now())
  await writeLoomdActivationTransaction(options, transaction)

  // Restore before launching: older builds must never load newer state.
  const restored = parseLoomdSnapshotRestore(
    await execLoomdStateMutationOr(
      options,
      restoreLoomdStateSnapshotCommand(
        options.host,
        options.userDataDir,
        loomdSnapshotPath(options, snapshot.dirName),
        loomdRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  if (restored !== 'restored') {
    const recovered = await putIncumbentBack(options, lock, transaction, incumbent)
    return {
      outcome: 'failed',
      code: 'loomd_rollback_restore_failed',
      reason: `The pre-activation snapshot could not be restored (${restored}). ${recovered}`
    }
  }
  transaction = withLoomdRollbackPhase(transaction, 'rollback-state-restored', now())
  await writeLoomdActivationTransaction(options, transaction)

  const targetDir = loomdSlotDir(options, safety.target)
  const { verdict, launchError } = await launchAndJudgeLoomdSlot(options, {
    remoteInstallDir: targetDir,
    fullVersion: safety.target,
    buildHash: options.targetBuildHash
  })
  if (verdict.decision === 'reject') {
    const reason =
      launchError === undefined
        ? verdict.reason
        : `It failed while starting: ${errorMessage(launchError)}`
    const recovered = await restoreAfterRejectedCandidate(options, lock, {
      launchedDir: targetDir,
      launchedVersion: safety.target,
      transactionStartedAt: transaction.startedAt,
      incumbent,
      restoreState: rescueVerdict(transaction),
      launchedFromState: rollbackStartingState(transaction)
    })
    return {
      outcome: 'failed',
      code: launchError === undefined ? verdict.code : 'loomd_rollback_target_launch_failed',
      reason: await withLoomdLogTail(
        options,
        targetDir,
        `The rollback target ${safety.target} did not come up healthy: ${reason} ${recovered} ` +
          `Its stderr is at ${joinRemotePath(options.host, targetDir, LOOMD_LOG_FILENAME)}.`
      )
    }
  }

  // Until target readiness is proven, active must still identify the recoverable incumbent.
  transaction = withLoomdRollbackPhase(transaction, 'target-ready', now())
  await writeLoomdActivationTransaction(options, transaction)
  await writeLoomdActivationRecord(options, transaction.recordAfter)
  return {
    outcome: 'rolled-back',
    target: safety.target,
    discarded: safety.safety === 'lossy' ? safety.discards : [],
    verdict
  }
}

type RestoreState = Parameters<typeof putTransactionIncumbentBack>[2]['restoreState']

function rescueVerdict(transaction: LoomdRollbackTransaction): RestoreState {
  return transaction.rescue.state === 'pending' ? null : transaction.rescue
}

async function putIncumbentBack(
  options: LoomdRollbackOptions,
  lock: LoomdActivationLockControl,
  transaction: LoomdRollbackTransaction,
  incumbent: LoomdSlotIdentity
): Promise<string> {
  const failure = await putTransactionIncumbentBack(options, lock, {
    transactionStartedAt: transaction.startedAt,
    launchedVersion: null,
    incumbent,
    restoreState: rescueVerdict(transaction)
  })
  return failure ?? `loomd ${incumbent.version} was restored and is serving again.`
}
