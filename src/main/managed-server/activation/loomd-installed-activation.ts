/** Journal durably before mutation so interrupted deploys can finish or recover. Release the fence only once the host is provably settled on one slot. */
import { loomdRemoteBaseDir } from '../install/loomd-remote-windows-node'
import { randomUUID } from 'node:crypto'
import type { LoomdDeployOptions, LoomdDeployResult } from '../install/loomd-remote-deploy'
import { withActivatedVersion } from './loomd-activation-record'
import {
  readLoomdActivationRecord,
  writeLoomdActivationRecord
} from './loomd-activation-record-store'
import { launchAndJudgeLoomdSlot } from './loomd-candidate-launch-verdict'
import { recountLostInProcessCount } from './loomd-update-plan'
import {
  asksCandidateForLiveDaemons,
  awaitsCandidateDaemonProbe,
  censusForLockedRecord,
  countedLockedRecord,
  loomdUpdatePlanner,
  type LoomdUpdatePlan
} from './loomd-activation-census'
import { runFencedStop } from './loomd-fenced-stop'
import { LOOMD_LOG_FILENAME } from '../install/loomd-remote-host-support'
import {
  LOOMD_SNAPSHOT_SPACE_INSUFFICIENT_CODE,
  loomdSnapshotRoomRefusal
} from '../host-state/loomd-snapshot-room'
import { loomdSnapshotDirName } from '../host-state/loomd-state-snapshot'
import { captureLoomdActivationSnapshot } from './loomd-activation-snapshot-capture'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { computeLocalLoomdBuildHash } from '../install/loomd-local-build-hash'
import { preflightLoomdCandidate } from './loomd-candidate-preflight'
import type { LoomdActivationLockControl } from './loomd-activation-lock'
import type { LoomdActivateTransaction } from './loomd-activation-transaction'
import {
  createLoomdActivationTransaction,
  withLoomdActivationCandidateReady,
  withLoomdActivationIncumbentStopped,
  withLoomdActivationSnapshot
} from './loomd-activation-transaction-transitions'
import { writeLoomdActivationTransaction } from './loomd-activation-transaction-store'
import { execLoomdRemoteOr, withoutAbortSignal } from '../install/loomd-remote-runtime-control'
import {
  initialLoomdActivationAdmissionCommand,
  parseInitialLoomdActivationAdmission
} from './loomd-initial-activation-admission'
import { loomdSlotDir, type LoomdSlotIdentity } from './loomd-recovery-slot'
import {
  resolveTransactionIncumbent,
  restartAfterSnapshotFailure,
  restoreAfterRejectedCandidate,
  stopTransactionIncumbent
} from './loomd-transaction-incumbent'
import { withLoomdLogTail } from '../install/loomd-remote-log-tail'
import { loomdCandidateLaunchFailureCode } from '../../loomd/diagnostics/loomd-host-unavailable'
import { errorMessage } from '../../../shared/errors/error-message'

type Outcome = Extract<LoomdDeployResult, { outcome: 'installed-not-activated' }>

export const LOOMD_ACTIVATION_POLICY_REFUSED_CODE = 'loomd_activation_policy_refused'

export async function activateInstalledLoomd(
  options: LoomdDeployOptions & { localLoomdDir: string },
  fullVersion: string,
  remoteDir: string,
  lock: LoomdActivationLockControl
): Promise<LoomdDeployResult> {
  const now = options.now ?? ((): Date => new Date())
  const notActivated = (
    code: string,
    reason: string,
    extra: { startCheckFailed?: true; forceable?: true } = {}
  ): Outcome => ({ outcome: 'installed-not-activated', fullVersion, code, reason, ...extra })
  const deferred = (defer: Extract<LoomdUpdatePlan, { action: 'defer' }>): Outcome =>
    notActivated(defer.code, defer.reason, defer.forceable ? { forceable: true } : {})
  const record = await readLoomdActivationRecord(options)
  const planFor = loomdUpdatePlanner(record, fullVersion, options.force)
  const census = censusForLockedRecord(options, record)
  let plan = planFor(census)
  if (plan.action === 'noop') {
    return { outcome: 'already-active', fullVersion }
  }
  const refusal = options.admitRecord?.(record, fullVersion)
  if (refusal) {
    return notActivated(LOOMD_ACTIVATION_POLICY_REFUSED_CODE, refusal)
  }
  // Read the candidate's identity before any stop: a bundle without the Node launcher
  // (e.g. a standalone Bun build) must refuse here, while the incumbent still serves.
  let candidateBuildHash: string
  try {
    candidateBuildHash = computeLocalLoomdBuildHash(options.localLoomdDir)
  } catch (error) {
    return notActivated(
      'loomd_candidate_identity_unreadable',
      `The ${fullVersion} bundle at ${options.localLoomdDir} has no readable launcher to prove ` +
        `which build a launch serves: ${errorMessage(error)} Nothing was stopped.`,
      { startCheckFailed: true }
    )
  }
  const asksCandidate = asksCandidateForLiveDaemons(census, options.force)
  if (plan.action === 'defer' && !awaitsCandidateDaemonProbe(census, plan, asksCandidate)) {
    return deferred(plan)
  }
  const preflight = await preflightLoomdCandidate(
    { ...options, remoteInstallDir: remoteDir, fullVersion },
    asksCandidate
  )
  if ('failure' in preflight) {
    return notActivated(preflight.code, preflight.failure, { startCheckFailed: true })
  }
  const { hostDaemonProtocols } = preflight
  plan = planFor(census, hostDaemonProtocols)
  if (plan.action === 'defer') {
    return deferred(plan)
  }

  // Proven not running and unstartable (#52171): it is never relaunched here, so its hash is not needed.
  let leaveStopped = census.incumbentStopped === true
  let incumbent: LoomdSlotIdentity | null = null
  if (record.active) {
    const resolved = await resolveTransactionIncumbent(options, record.active, leaveStopped)
    if ('unverified' in resolved) {
      return notActivated(
        'loomd_incumbent_identity_unverifiable',
        `The active loomd ${record.active} build identity could not be verified before ` +
          `stopping it: ${resolved.unverified} Nothing was stopped.`
      )
    }
    incumbent = resolved
  } else {
    const admission = parseInitialLoomdActivationAdmission(
      await execLoomdRemoteOr(
        options,
        initialLoomdActivationAdmissionCommand(
          options.host,
          options.userDataDir,
          remoteDir,
          options.nodePath
        )
      )
    )
    if (admission.decision === 'defer') {
      return notActivated(admission.code, admission.reason)
    }
  }

  // Scan snapshot room before recount so slow scans cannot outdate stop admission.
  const roomless = await loomdSnapshotRoomRefusal(options, record, fullVersion)
  if (roomless) {
    return notActivated(LOOMD_SNAPSHOT_SPACE_INSUFFICIENT_CODE, roomless)
  }

  const startedAt = now()
  let transaction: LoomdActivateTransaction = createLoomdActivationTransaction({
    transactionId: randomUUID(),
    candidateVersion: fullVersion,
    appVersion: options.appVersion,
    recordBefore: record,
    snapshotDirName: loomdSnapshotDirName(fullVersion, startedAt.getTime()),
    now: startedAt
  })
  const beginMutating = (): void => {
    lock.retainOnError()
    // After mutation starts, cancellation would strand a stopped host; finish or roll back.
    options = withoutAbortSignal(options)
  }
  if (incumbent) {
    // Recount immediately before stop; the initial census may predate a long upload.
    const fenced = await runFencedStop({
      recountCensus: () =>
        countedLockedRecord(options, record)
          ? options.recountCensus()
          : Promise.reject(new Error('not the incumbent this update counted')),
      releaseIncumbentAdmission: options.releaseIncumbentAdmission,
      now: () => now().getTime(),
      refuse: (recounted) => {
        const plan =
          recountLostInProcessCount(census, recounted) ?? planFor(recounted, hostDaemonProtocols)
        return plan.action === 'defer' ? deferred(plan) : null
      },
      prepare: () => writeLoomdActivationTransaction(options, transaction),
      stale: () =>
        notActivated(
          'loomd_update_terminal_census_unavailable',
          'The terminal count went stale before the current server could be stopped, so nothing ' +
            'was stopped. Loom will try the update again.'
        ),
      stop: () => {
        beginMutating()
        // A stop that signalled a live process proves the incumbent was serving after all.
        return stopTransactionIncumbent(
          options,
          incumbent,
          lock,
          () => {
            leaveStopped = false
          },
          remoteDir
        )
      },
      stopMayHaveBeenSent: (unstopped) => unstopped === null || unstopped.stopMayBeUnderway
    })
    if ('refused' in fenced) {
      return fenced.refused
    }
    if (fenced.stopped) {
      return notActivated(
        'loomd_outgoing_stop_incomplete',
        `${fenced.stopped.reason} No snapshot was taken and the candidate was not started. Loom ` +
          'requires matching runtime readiness before signaling an incumbent and confirmed exit ' +
          'before snapshotting.'
      )
    }
  } else {
    await writeLoomdActivationTransaction(options, transaction)
    beginMutating()
  }
  transaction = withLoomdActivationIncumbentStopped(transaction, now())
  await writeLoomdActivationTransaction(options, transaction)

  const captured = await captureLoomdActivationSnapshot(options, transaction, record)
  if (captured.state === 'failed') {
    const { reason } = captured
    const restarted = incumbent
      ? ` The incumbent was stopped before snapshotting; ${await restartAfterSnapshotFailure(options, incumbent, lock, leaveStopped)}`
      : ''
    throw new Error(
      `Could not snapshot ${options.userDataDir} before activating ${fullVersion}` +
        `${reason ? `: ${reason}` : ''}. Loom's persisted state carries no schema version, so ` +
        'without a snapshot a rollback has no way back. Refusing to activate. Fix what stops ' +
        `the copy (often a full disk or quota on ${loomdRemoteBaseDir(options.host, options.remoteHome)}), ` +
        `then reconnect.${restarted}`
    )
  }
  const { snapshot } = captured
  transaction = withLoomdActivationSnapshot(transaction, captured.state, now())
  await writeLoomdActivationTransaction(options, transaction)

  const { verdict, launchError } = await launchAndJudgeLoomdSlot(options, {
    remoteInstallDir: remoteDir,
    fullVersion,
    buildHash: candidateBuildHash
  })
  if (verdict.decision === 'reject') {
    const [code, reason] =
      launchError === undefined
        ? [verdict.code, verdict.reason]
        : [
            loomdCandidateLaunchFailureCode(launchError),
            `The candidate failed while starting: ${errorMessage(launchError)}`
          ]
    const restored = await restoreAfterRejectedCandidate(options, lock, {
      launchedDir: loomdSlotDir(options, transaction.candidateVersion),
      launchedVersion: transaction.candidateVersion,
      transactionStartedAt: transaction.startedAt,
      incumbent,
      restoreState: transaction.snapshot,
      leaveIncumbentStopped: leaveStopped
    })
    const located =
      `${reason} Candidate stderr is at ` +
      `${joinRemotePath(options.host, remoteDir, LOOMD_LOG_FILENAME)}. ${restored}`
    return notActivated(code, await withLoomdLogTail(options, remoteDir, located), {
      startCheckFailed: true
    })
  }

  const recordAfter = withActivatedVersion(record, fullVersion, snapshot, now(), options.appVersion)
  transaction = withLoomdActivationCandidateReady(transaction, recordAfter, now())
  await writeLoomdActivationTransaction(options, transaction)
  await writeLoomdActivationRecord(options, recordAfter)
  return { outcome: 'installed-and-activated', fullVersion, verdict }
}
