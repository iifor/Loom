import {
  redactRuntimeEnvironment,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'

import type { LoomdManagedRollbackResult } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import { probeActiveLoomdReadiness } from '../activation/loomd-active-readiness'
import { CURRENT_LOOMD_DAEMON_PROTOCOL } from '../activation/loomd-daemon-protocol-crossing'
import {
  managedLoomdInstallDir,
  managedLoomdSlot,
  resolveLinkedLoomdContext
} from './loomd-managed-runtime-context'

import { readRemoteLoomdBuildHash } from '../install/loomd-remote-build-hash'
import { rollbackLoomd } from '../install/loomd-remote-rollback'
import { collectManagedTerminalCensus } from './loomd-terminal-census-client'
import { updateTerminalCounts } from '../activation/loomd-fenced-stop'
import { rollbackLiveChatRefusal } from './loomd-rollback-admission'
import { findIncompleteManagedLoomdMigration } from './loomd-managed-migration-status'
import { latestLoomdMigrationInto } from '../../persistence/migrating-loomd-catalog/cutover-journals/loomd-migration-rollback-mark'
import { refreshMaintainedLoomdPairing } from './loomd-maintenance-pairing-refresh'

import {
  type LifecycleArgs,
  withManagedLoomdLifecycle,
  followLaunchedServerPort
} from './loomd-managed-lifecycle'

export async function rollbackManagedLoomdEnvironment(
  userDataPath: string,
  args: LifecycleArgs
): Promise<LoomdManagedRollbackResult> {
  return await withManagedLoomdLifecycle(
    userDataPath,
    args.selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedLoomdContext(environment, deployment, args.signal)
      const record = context.activationRecord
      const target = record.previous
      if (!target) {
        return {
          outcome: 'refused',
          code: 'loomd_rollback_no_target',
          reason: 'This server has no previous version to roll back to.'
        }
      }
      const crossing = migrationRollbackRefusal(userDataPath, environment, record.activatedAt)
      if (crossing) {
        return crossing
      }
      const slot = managedLoomdSlot(context, deployment.remotePort, args.signal)
      const targetDir = managedLoomdInstallDir(context, target)
      const { countFirst, ...recount } = updateTerminalCounts((options) =>
        collectManagedTerminalCensus(userDataPath, environment, record, undefined, options)
      )
      // Recount under lock before rollback stop; this initial census closes no admission.
      const census = await countFirst()
      const chats = rollbackLiveChatRefusal(census)
      if (chats) {
        return chats
      }
      // Require idle because this client cannot prove the older build's daemon protocol attaches to live terminals.
      if (census.liveSessions !== 0) {
        return {
          outcome: 'refused',
          code:
            census.liveSessions === null
              ? 'loomd_rollback_census_unavailable'
              : 'loomd_rollback_terminals_running',
          reason:
            census.liveSessions === null
              ? 'The server could not count its terminals and kept chats. Retry when it answers.'
              : 'Close any terminals or kept chats on this server before rolling it back.'
        }
      }
      const targetBuildHash = await readRemoteLoomdBuildHash(slot, targetDir)
      const result = await rollbackLoomd({
        ...slot,
        record,
        census,
        ...recount,
        targetBuildHash,
        targetDaemonProtocol: CURRENT_LOOMD_DAEMON_PROTOCOL
      })
      if (result.outcome !== 'rolled-back') {
        return result
      }
      const readiness = await probeActiveLoomdReadiness(
        { ...slot, remoteInstallDir: targetDir },
        { buildHash: targetBuildHash, fullVersion: result.target }
      )
      const updated = await refreshMaintainedLoomdPairing(userDataPath, environment.id, readiness)
      await followLaunchedServerPort(userDataPath, environment.id)
      return {
        outcome: 'rolled-back',
        environment: redactRuntimeEnvironment(updated),
        activeVersion: result.target,
        discarded: result.discarded
      }
    }
  )
}

/** A post-activation migration is absent from the rollback snapshot; restoring it would discard imported state. */
function migrationRollbackRefusal(
  userDataPath: string,
  environment: KnownRuntimeEnvironment,
  activatedAt: string | null
): LoomdManagedRollbackResult | null {
  if (findIncompleteManagedLoomdMigration(userDataPath, environment.id)) {
    return {
      outcome: 'refused',
      code: 'loomd_rollback_migration_in_progress',
      reason: 'A migration into this server is still running. Finish it before rolling back.'
    }
  }
  const migratedAt = latestLoomdMigrationInto(userDataPath, environment)
  if (migratedAt && (activatedAt === null || Date.parse(activatedAt) < Date.parse(migratedAt))) {
    return {
      outcome: 'refused',
      code: 'loomd_rollback_crosses_migration',
      reason:
        "The previous version's state predates the projects migrated onto this server; " +
        'rolling back would lose them. Deploy forward instead.'
    }
  }
  return null
}
