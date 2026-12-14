/** Registered destinations must abort/prove empty, then unregister before fence release so later starts cannot reclaim the host. Never-registered destinations held nothing. */
import { removeManagedLoomdEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-loomd-store'
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import type { KnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { closeLoomdManagedTunnel } from '../../lifecycle/loomd-managed-tunnel'
import {
  abortLoomdMigrationCutover,
  type LoomdMigrationAbortResult,
  type LoomdMigrationCutoverContext,
  type LoomdMigrationDestinationCatalog
} from './loomd-migration-cutover-coordinator'
import { findLoomdMigrationSourceCutoverForTarget } from '../../../persistence/migrating-loomd-catalog/cutover-journals/loomd-migration-cutover-journal'
import {
  releaseLoomdMigrationFence,
  releaseUndeployedMigrationFence
} from '../../../ssh/migration-source/loomd-migration-source-fence'

export async function abandonLoomdConversion(args: {
  userDataPath: string
  store: LoomdMigrationCutoverContext['store']
  claims: LoomdMigrationCutoverContext['claims']
  targetId: string
  destinationFor: (environment: KnownRuntimeEnvironment) => LoomdMigrationDestinationCatalog
}): Promise<LoomdMigrationAbortResult | 'none'> {
  const cutover = findLoomdMigrationSourceCutoverForTarget(args.userDataPath, args.targetId)
  // Committed delta chains resolve only through the delta flow.
  if (!cutover || cutover.supersedesMigrationId) {
    return 'none'
  }
  const isRegistered = async (id: string): Promise<boolean> =>
    (await listEnvironments(args.userDataPath)).some((entry) => entry.id === id)
  const environment = (await listEnvironments(args.userDataPath)).find(
    (entry) => entry.id === cutover.destinationEnvironmentId
  )
  if (!environment) {
    await releaseUndeployedMigrationFence({ ...args, isDestinationRegistered: isRegistered })
    return 'none'
  }
  const context = { ...args, destination: args.destinationFor(environment) }
  return abortLoomdMigrationCutover(context, cutover.migrationId, async (aborted) => {
    await closeLoomdManagedTunnel(environment.id).catch(() => undefined)
    await removeManagedLoomdEnvironment(args.userDataPath, environment.id)
    await releaseLoomdMigrationFence(context, aborted)
  })
}
