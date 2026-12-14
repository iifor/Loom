import type { LoomdManagedRuntimeStatus } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import { runTargetLifecycle } from '../../ipc/ssh/ssh-target-lifecycle-queue'
import type { LoomdActivationTransaction } from '../activation/loomd-activation-transaction'
import { readLoomdActivationTransaction } from '../activation/loomd-activation-transaction-store'
import {
  requireManagedLoomdEnvironment,
  resolveLinkedLoomdContext
} from './loomd-managed-runtime-context'
import { currentManagedLoomdUpdateDeferral } from './loomd-managed-update-deferrals'
import { findIncompleteManagedLoomdMigration } from './loomd-managed-migration-status'
import { collectManagedTerminalCensus } from './loomd-terminal-census-client'
import { UNVERIFIABLE_LOOMD_TERMINAL_CENSUS } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { bundledManagedLoomdVersion } from './loomd-managed-auto-update'
import { availableManagedLoomdUpdate } from './loomd-managed-update-decision'

/** Read host records without repairing them. */
export async function getManagedLoomdRuntimeStatus(
  userDataPath: string,
  selector: string,
  signal?: AbortSignal,
  options: { terminalCensus?: boolean } = {}
): Promise<LoomdManagedRuntimeStatus> {
  const { environment, deployment } = await requireManagedLoomdEnvironment(userDataPath, selector)
  const { status, record, serverTarget } = await runTargetLifecycle(
    deployment.sshTargetId,
    async () => {
      const context = await resolveLinkedLoomdContext(environment, deployment, signal)
      const record = context.activationRecord
      const transaction = await readLoomdActivationTransaction({
        conn: context.connection,
        host: context.host,
        remoteHome: context.remoteHome,
        signal
      })
      const status: LoomdManagedRuntimeStatus = {
        environmentId: environment.id,
        sshTargetId: context.target.id,
        activeVersion: record.active,
        activeAppVersion: record.active ? (record.activeAppVersion ?? null) : null,
        previousVersion: record.previous,
        activatedAt: record.activatedAt,
        rollbackAvailable: Boolean(record.previous && record.snapshot),
        recovery: transaction ? managedRecoveryStatus(transaction) : null,
        terminals:
          options.terminalCensus === false
            ? UNVERIFIABLE_LOOMD_TERMINAL_CENSUS
            : await collectManagedTerminalCensus(userDataPath, environment, record),
        migration: migrationStatus(userDataPath, environment.id),
        deferredUpdate: currentManagedLoomdUpdateDeferral(environment.id, record)
      }
      return { status, record, serverTarget: context.serverTarget }
    }
  )
  // Outside the host queue: hashing the local template must not hold up host actions.
  // A local template fault hides only the offer, never the host's status.
  const candidateVersion = await bundledManagedLoomdVersion(serverTarget).catch(() => null)
  return {
    ...status,
    availableUpdate: availableManagedLoomdUpdate({
      record,
      candidateVersion,
      appVersion: getAppEnvironment().getVersion(),
      deferredCandidateVersion: status.deferredUpdate?.candidateVersion ?? null
    })
  }
}

function managedRecoveryStatus(
  transaction: LoomdActivationTransaction
): NonNullable<LoomdManagedRuntimeStatus['recovery']> {
  switch (transaction.operation) {
    case 'activate':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.candidateVersion,
        startedAt: transaction.startedAt
      }
    case 'rollback':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.targetVersion,
        startedAt: transaction.startedAt
      }
    case 'decommission':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.activeVersion,
        startedAt: transaction.startedAt
      }
  }
}

function migrationStatus(
  userDataPath: string,
  environmentId: string
): LoomdManagedRuntimeStatus['migration'] {
  const migration = findIncompleteManagedLoomdMigration(userDataPath, environmentId)
  return migration
    ? { migrationId: migration.migrationId, phase: migration.phase, startedAt: migration.startedAt }
    : null
}
