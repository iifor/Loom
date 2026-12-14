// Keep claims, tunnels and registration until the host proves server exit.
import type {
  LoomdManagedCancelStopResult,
  LoomdManagedForgetResult,
  LoomdManagedStopResult
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import type { LoomdDaemonRetirementVerdict } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'
import { removeManagedLoomdEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-managed-loomd-store'
import { listEnvironments } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { findManagedSshTwin } from '../../../shared/remote-runtime/host-catalog/runtime-environment-host-key-match'
import type {
  KnownRuntimeEnvironment,
  LoomdSshDeploymentLink
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { recoverInterruptedLoomdActivation } from '../activation/loomd-activation-recovery'
import { withStaleLoomdActivationRecoveryLock } from '../activation/loomd-activation-lock'
import { readLoomdActivationTransaction } from '../activation/loomd-activation-transaction-store'
import { reconcileLoomdDecommission } from './loomd-decommission-recovery'
import { cancelRemoteLoomdManagedStop } from './loomd-managed-remote-stop'
import {
  managedLoomdSlot,
  requireManagedLoomdInfrastructure,
  resolveLinkedLoomdContext
} from './loomd-managed-runtime-context'
import { closeLoomdManagedTunnel, ensureLoomdManagedTunnel } from './loomd-managed-tunnel'
import { clearManagedLoomdUpdateDeferral } from './loomd-managed-update-deferrals'
import { removeLoomdMigrationJournalsForDestination } from '../../persistence/migrating-loomd-catalog/cutover-journals/loomd-migration-cutover-journal'
import { decommissionRemoteLoomd } from '../install/loomd-remote-decommission'
import { withManagedLoomdLifecycle } from './loomd-managed-lifecycle'
import { collectManagedTerminalCensus } from './loomd-terminal-census-client'
import { RemoteInstallLockBusyError } from '../install/remote-install-lock'

type ManagedLoomdStopPolicy = {
  isActiveEnvironment: (environmentId: string) => boolean
  retireLocalState: (environmentId: string) => Promise<void> | void
  /** Runs inside the host's lifecycle, so a Connect queued behind the unlink still wins. */
  releaseHostTransport: (sshTargetId: string) => Promise<void>
}

type Refusal = Extract<LoomdManagedStopResult, { outcome: 'refused' }>
type Stopped = { version: string | null; retirement: LoomdDaemonRetirementVerdict | null }

function refuse(verdict: Refusal['verdict'], code: string, reason: string): Refusal {
  return { outcome: 'refused', verdict, code, reason }
}

export async function stopManagedLoomdEnvironment(
  userDataPath: string,
  args: { selector: string; signal?: AbortSignal },
  policy: ManagedLoomdStopPolicy
): Promise<LoomdManagedStopResult> {
  return await withManagedLoomdLifecycle(userDataPath, args.selector, async (managed) => {
    const { environment, deployment } = managed
    if (policy.isActiveEnvironment(environment.id)) {
      return refuse(
        'live',
        'loomd_stop_active_environment',
        'This server is the default host for new projects. Make another host the default in Remote Loom servers settings before stopping it.'
      )
    }
    const stopped = await stopRemote(userDataPath, environment, deployment, args.signal)
    if ('outcome' in stopped) {
      return stopped
    }
    await unlinkEnvironmentLocally(userDataPath, environment, deployment, policy)
    return {
      outcome: 'unlinked',
      verdict: 'exited',
      environmentId: environment.id,
      sshTargetId: deployment.sshTargetId,
      stoppedVersion: stopped.version,
      retirement: stopped.retirement
    }
  })
}

/** Forget local state without assuming host exit; later connects may relink a still-running server. */
export async function forgetManagedLoomdEnvironment(
  userDataPath: string,
  args: { selector: string },
  policy: ManagedLoomdStopPolicy
): Promise<LoomdManagedForgetResult> {
  return await withManagedLoomdLifecycle(userDataPath, args.selector, (managed) =>
    forgetLinkedEnvironment(userDataPath, managed, policy)
  )
}

/** Forget one of two saved entries for one managed server; the other keeps managing it, so the host is not contacted. */
export async function forgetRedundantManagedLoomdEnvironment(
  userDataPath: string,
  args: { selector: string },
  policy: ManagedLoomdStopPolicy
): Promise<LoomdManagedForgetResult> {
  return await withManagedLoomdLifecycle(userDataPath, args.selector, async (managed) => {
    // Checked in the queue and unlinked in the same tick, so two Removes cannot each count the other as the twin.
    if (!findManagedSshTwin(await listEnvironments(userDataPath), managed.environment)) {
      return refuse(
        'live',
        'loomd_forget_no_managed_twin',
        'No other saved entry manages this server anymore, so removing this one would leave it unmanaged. Stop it instead.'
      )
    }
    return forgetLinkedEnvironment(userDataPath, managed, policy)
  })
}

async function forgetLinkedEnvironment(
  userDataPath: string,
  {
    environment,
    deployment
  }: { environment: KnownRuntimeEnvironment; deployment: LoomdSshDeploymentLink },
  policy: ManagedLoomdStopPolicy
): Promise<LoomdManagedForgetResult> {
  if (policy.isActiveEnvironment(environment.id)) {
    return refuse(
      'live',
      'loomd_forget_active_environment',
      'This server is the default host for new projects. Make another host the default in Remote Loom servers settings before forgetting it.'
    )
  }
  await unlinkEnvironmentLocally(userDataPath, environment, deployment, policy)
  return {
    outcome: 'forgotten',
    verdict: 'unverifiable',
    environmentId: environment.id,
    sshTargetId: deployment.sshTargetId
  }
}

async function stopRemote(
  userDataPath: string,
  environment: KnownRuntimeEnvironment,
  deployment: LoomdSshDeploymentLink,
  signal?: AbortSignal,
  retried = false
): Promise<Stopped | Refusal> {
  const context = await resolveLinkedLoomdContext(environment, deployment, signal)
  const slot = managedLoomdSlot(context, deployment.remotePort, signal)
  const transaction = await readLoomdActivationTransaction(slot)
  if (transaction?.operation === 'decommission') {
    // Resume the exact interrupted stop from its journal.
    const recovered = await recoverInterruptedLoomdActivation(slot)
    if (recovered.outcome === 'recovered' && recovered.activeVersion === null) {
      return { version: transaction.activeVersion, retirement: null }
    }
    if (recovered.outcome === 'refused') {
      return refuse(recovered.verdict, recovered.code, recovered.reason)
    }
    if (recovered.outcome === 'pending') {
      return refuse('unverifiable', recovered.code, recovered.reason)
    }
    // Another run may settle recovery first; restart from its resulting record.
    if (recovered.outcome === 'none') {
      return retried
        ? refuse(
            'unverifiable',
            'loomd_stop_journal_changed',
            'Another run on this server changed its stop while this one waited. Refresh and retry.'
          )
        : stopRemote(userDataPath, environment, deployment, signal, true)
    }
    return refuse(
      'live',
      'loomd_stop_withdrawn',
      'The interrupted stop was withdrawn and the server keeps serving. Stop it again.'
    )
  }
  if (transaction) {
    return refuse(
      'unverifiable',
      'loomd_activation_recovery_required',
      'An earlier update on this server was interrupted. Recover it before stopping.'
    )
  }
  const record = context.activationRecord
  if (!record.active) {
    return { version: null, retirement: null }
  }
  const census = await collectManagedTerminalCensus(userDataPath, environment, record)
  const result = await decommissionRemoteLoomd({
    ...slot,
    record,
    census,
    fencedCensus: (options) =>
      collectManagedTerminalCensus(userDataPath, environment, record, undefined, options)
  })
  if (result.outcome === 'refused') {
    return refuse(result.verdict, result.code, result.reason)
  }
  return { version: result.version, retirement: result.retirement }
}

async function unlinkEnvironmentLocally(
  userDataPath: string,
  environment: KnownRuntimeEnvironment,
  deployment: LoomdSshDeploymentLink,
  policy: ManagedLoomdStopPolicy
): Promise<void> {
  // Remove registration before releasing claims so crashes leave a resumable hidden target.
  await removeManagedLoomdEnvironment(userDataPath, environment.id)
  await policy.retireLocalState(environment.id)
  await closeLoomdManagedTunnel(environment.id)
  const { claims } = requireManagedLoomdInfrastructure()
  claims.releaseForUserRemoval(deployment.sshTargetId, environment.id)
  clearManagedLoomdUpdateDeferral(environment.id)
  await claims.flush()
  // Clear journals after the fence; stale leftovers are recoverable on later conversion.
  removeLoomdMigrationJournalsForDestination(userDataPath, deployment.sshTargetId, environment.id)
  // No server serves the host now, and an unserved host never stays connected.
  await policy.releaseHostTransport(deployment.sshTargetId)
}

export async function cancelManagedLoomdStop(
  userDataPath: string,
  args: { selector: string; signal?: AbortSignal }
): Promise<LoomdManagedCancelStopResult> {
  return await withManagedLoomdLifecycle(userDataPath, args.selector, async (managed) => {
    const { environment, deployment } = managed
    const context = await resolveLinkedLoomdContext(environment, deployment, args.signal)
    const slot = managedLoomdSlot(context, deployment.remotePort, args.signal)
    let result: LoomdManagedCancelStopResult
    try {
      result = await withStaleLoomdActivationRecoveryLock(slot, async (lock) => {
        const transaction = await readLoomdActivationTransaction(slot)
        if (transaction?.operation !== 'decommission') {
          if (transaction) {
            lock.retain()
          }
          return { outcome: 'none' }
        }
        if (transaction.phase === 'process-exited') {
          lock.retain()
          return { outcome: 'already-stopped' }
        }
        if (transaction.request) {
          const cancellation = await cancelRemoteLoomdManagedStop(slot, transaction.request)
          if (cancellation.outcome !== 'canceled') {
            lock.retain()
            return {
              outcome: 'refused',
              verdict: 'live',
              code: 'loomd_stop_already_dispatched',
              reason: 'loomd already acted on the stop and is shutting down; it cannot be canceled.'
            }
          }
        }
        const kept = await reconcileLoomdDecommission(slot, {
          action: 'keep-serving',
          version: transaction.activeVersion
        })
        if (kept.outcome !== 'recovered' || !kept.activeVersion) {
          lock.retain()
          return {
            outcome: 'refused',
            verdict: 'unverifiable',
            code: 'loomd_stop_cancel_unverifiable',
            reason: 'The stop was withdrawn but the server could not be shown to be serving.'
          }
        }
        return { outcome: 'canceled', activeVersion: kept.activeVersion }
      })
    } catch (error) {
      if (error instanceof RemoteInstallLockBusyError) {
        return {
          outcome: 'refused',
          verdict: 'unverifiable',
          code: 'loomd_stop_still_running',
          reason: 'A stop on this server may still be running. Retry after it settles.'
        }
      }
      throw error
    }
    if (result.outcome === 'canceled') {
      await ensureLoomdManagedTunnel(userDataPath, environment.id)
    }
    return result
  })
}
