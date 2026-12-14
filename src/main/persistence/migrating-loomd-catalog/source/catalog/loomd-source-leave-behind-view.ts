// Offer "Move anyway" only when a consent-free preview shows it clears the blockers.
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import { collectLoomdMigrationUntransferredDependencyCensus } from '../sessions/loomd-source-dependency-census'
import { collectLoomdMigrationSourceDormantState } from '../dormancy/loomd-source-dormant-state'
import type { LoomdMigrationDeltaView } from './loomd-source-delta-view'

export function createLoomdMigrationLeaveBehindView(
  runtime: Pick<StoreRuntimeState, 'state' | 'terminalScrollbackSnapshotStorage'>,
  targetId: string
): LoomdMigrationDeltaView {
  // Read-only collectors make a shallow copy sufficient.
  const state = {
    ...runtime.state,
    sshTargets: runtime.state.sshTargets.map((target) =>
      target.id === targetId
        ? { ...target, managedServerLeaveBehind: { confirmedAt: new Date(0).toISOString() } }
        : target
    )
  }
  const storage = runtime.terminalScrollbackSnapshotStorage
  return {
    getRepos: () => state.repos,
    getFolderWorkspaces: () => state.folderWorkspaces,
    getProjectGroups: () => state.projectGroups,
    collectLoomdMigrationSourceDormantState: (source, catalog, destinationEnvironmentId) =>
      collectLoomdMigrationSourceDormantState(
        state,
        source,
        catalog,
        storage,
        destinationEnvironmentId
      ).payload,
    inspectLoomdMigrationUntransferredDependencies: (manifest) =>
      collectLoomdMigrationUntransferredDependencyCensus(state, manifest, storage)
  }
}
