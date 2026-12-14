// Export only additions from older builds by subtracting prior migrations from a profile copy.
import type {
  LoomdMigrationCatalogPayload,
  LoomdMigrationDormantStatePayload,
  LoomdMigrationManifest,
  LoomdMigrationManifestSource
} from '../../../../../shared/loomd-migration/loomd-migration-manifest'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import { subtractLoomdSourceCatalogState } from './loomd-source-catalog-subtraction'
import {
  collectLoomdMigrationUntransferredDependencyCensus,
  type LoomdMigrationSourceDependencyCensus
} from '../sessions/loomd-source-dependency-census'
import { subtractLoomdMigrationSourceDormantState } from '../dormancy/loomd-source-dormant-subtraction'
import { collectLoomdMigrationSourceDormantState } from '../dormancy/loomd-source-dormant-state'
import { subtractLoomdMigrationScopeWorkspaceSession } from '../sessions/loomd-source-workspace-session-subtraction'

export type LoomdMigrationDeltaView = {
  getRepos: () => Repo[]
  getFolderWorkspaces: () => FolderWorkspace[]
  getProjectGroups: () => ProjectGroup[]
  collectLoomdMigrationSourceDormantState: (
    source: LoomdMigrationManifestSource,
    catalog: LoomdMigrationCatalogPayload,
    destinationEnvironmentId?: string
  ) => LoomdMigrationDormantStatePayload
  inspectLoomdMigrationUntransferredDependencies: (
    manifest: LoomdMigrationManifest
  ) => LoomdMigrationSourceDependencyCensus
}

/** moved includes today's edits to previously migrated rows. */
export function createLoomdMigrationDeltaView(
  runtime: Pick<StoreRuntimeState, 'state' | 'terminalScrollbackSnapshotStorage'>,
  moved: LoomdMigrationManifest
): LoomdMigrationDeltaView {
  const state = structuredClone(runtime.state)
  subtractLoomdSourceCatalogState(state, moved)
  subtractLoomdMigrationSourceDormantState(state, moved)
  // The server owns the moved projects' tabs now, even ones the older build left unmovable.
  subtractLoomdMigrationScopeWorkspaceSession(state, moved)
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
