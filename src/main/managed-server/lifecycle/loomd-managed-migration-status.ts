import {
  isRetainedLoomdMigrationSourceCutover,
  type LoomdMigrationSourceCutover
} from '../../../shared/loomd-migration/loomd-migration-source-cutover'
import {
  getLoomdSshDeployment,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { listLoomdMigrationSourceCutovers } from '../../persistence/migrating-loomd-catalog/cutover-journals/loomd-migration-cutover-journal'

type LoomdManagedPendingMigration = {
  migrationId: string
  environmentId: string
  name: string
  sshTargetId: string
  phase: LoomdMigrationSourceCutover['phase']
  startedAt: string
}

/** Unreadable journals must not look like absent migrations. */
export function listPendingManagedLoomdMigrations(
  userDataPath: string
): LoomdManagedPendingMigration[] {
  return (
    listLoomdMigrationSourceCutovers(userDataPath)
      // Committed/retained journals preserve downgrade recovery, not pending migration work.
      .filter(
        (cutover) =>
          cutover.phase !== 'source-retired' && !isRetainedLoomdMigrationSourceCutover(cutover)
      )
      .map((cutover) => ({
        migrationId: cutover.migrationId,
        environmentId: cutover.destinationEnvironmentId,
        name: cutover.destinationName,
        sshTargetId: cutover.sshTargetId,
        phase: cutover.phase,
        startedAt: cutover.startedAt
      }))
  )
}

export function findIncompleteManagedLoomdMigration(
  userDataPath: string,
  environmentId: string
): LoomdManagedPendingMigration | null {
  return (
    listPendingManagedLoomdMigrations(userDataPath).find(
      (migration) => migration.environmentId === environmentId
    ) ?? null
  )
}

export function environmentMatchesManagedLoomdCutover(
  environment: KnownRuntimeEnvironment,
  cutover: LoomdMigrationSourceCutover
): boolean {
  const deployment = getLoomdSshDeployment(environment)
  return (
    environment.id === cutover.destinationEnvironmentId &&
    environment.name === cutover.destinationName &&
    deployment?.sshTargetId === cutover.sshTargetId &&
    deployment.sshTargetGeneration === cutover.sshTargetGeneration
  )
}
