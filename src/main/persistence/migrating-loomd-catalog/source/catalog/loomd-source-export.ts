// Export copies of relay-hosted SSH state without mutating source rows.
import {
  LOOMD_MIGRATION_SCROLLBACK_CHUNK_BYTES,
  type LoomdMigrationTerminalScrollbackSnapshot
} from '../../../../../shared/loomd-migration/loomd-migration-scrollback'
import type {
  LoomdMigrationCatalogPayload,
  LoomdMigrationDormantStatePayload,
  LoomdMigrationManifest,
  LoomdMigrationManifestSource
} from '../../../../../shared/loomd-migration/loomd-migration-manifest'
import { assertLoomdMigrationManifestDigest } from '../../../../loomd/migration/loomd-migration-manifest-digest'
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import {
  collectLoomdMigrationUntransferredDependencyCensus,
  type LoomdMigrationSourceDependencyCensus
} from '../sessions/loomd-source-dependency-census'
import {
  collectLoomdMigrationSourceDormantState,
  type LoomdMigrationSourceDormantInspection
} from '../dormancy/loomd-source-dormant-state'
import { readLoomdMigrationSourceScrollbackChunk } from '../scrollback/loomd-source-scrollback-state'
import {
  createLoomdMigrationDeltaView,
  type LoomdMigrationDeltaView
} from './loomd-source-delta-view'
import { syncLoomdMigrationScrollbackRetention } from '../scrollback/loomd-source-scrollback-retention'
import { createLoomdMigrationLeaveBehindView } from './loomd-source-leave-behind-view'
import {
  collectLoomdMigrationSourceDrafts,
  type LoomdMigrationSourceDrafts
} from '../worktrees/loomd-source-draft-rename'

type LoomdSourceExportRuntime = Pick<
  StoreRuntimeState,
  'state' | 'terminalScrollbackSnapshotStorage' | 'retainedScrollbackRefsByMigrationId'
>

const loomdSourceExportContext = Symbol('LoomdSourceExportPersistence')

export class LoomdSourceExportPersistence {
  readonly [loomdSourceExportContext]: LoomdSourceExportRuntime

  constructor(runtime: LoomdSourceExportRuntime) {
    this[loomdSourceExportContext] = runtime
  }

  collectLoomdMigrationSourceDormantState(
    source: LoomdMigrationManifestSource,
    catalog: LoomdMigrationCatalogPayload,
    destinationEnvironmentId?: string
  ): LoomdMigrationDormantStatePayload {
    const runtime = this[loomdSourceExportContext]
    return collectLoomdMigrationSourceDormantState(
      runtime.state,
      source,
      catalog,
      runtime.terminalScrollbackSnapshotStorage,
      destinationEnvironmentId
    ).payload
  }

  /** The export plus what it could not carry, for a move that must refuse rather than drop rows. */
  inspectLoomdMigrationSourceDormantState(
    source: LoomdMigrationManifestSource,
    catalog: LoomdMigrationCatalogPayload,
    destinationEnvironmentId?: string,
    daemonHistoryLeaf?: (tabId: string, leafId: string) => boolean
  ): LoomdMigrationSourceDormantInspection {
    const runtime = this[loomdSourceExportContext]
    return collectLoomdMigrationSourceDormantState(
      runtime.state,
      source,
      catalog,
      runtime.terminalScrollbackSnapshotStorage,
      destinationEnvironmentId,
      daemonHistoryLeaf
    )
  }

  collectLoomdMigrationSourceDrafts(manifest: LoomdMigrationManifest): LoomdMigrationSourceDrafts {
    return collectLoomdMigrationSourceDrafts(this[loomdSourceExportContext].state, manifest)
  }

  createLoomdMigrationDeltaView(moved: LoomdMigrationManifest): LoomdMigrationDeltaView {
    return createLoomdMigrationDeltaView(this[loomdSourceExportContext], moved)
  }

  /** Preview "Move anyway" without recording consent. */
  createLoomdMigrationLeaveBehindView(targetId: string): LoomdMigrationDeltaView {
    return createLoomdMigrationLeaveBehindView(this[loomdSourceExportContext], targetId)
  }

  inspectLoomdMigrationUntransferredDependencies(
    manifest: LoomdMigrationManifest
  ): LoomdMigrationSourceDependencyCensus {
    const runtime = this[loomdSourceExportContext]
    return collectLoomdMigrationUntransferredDependencyCensus(
      runtime.state,
      manifest,
      runtime.terminalScrollbackSnapshotStorage
    )
  }

  /** Retain unfinished migrations' snapshots even if their tabs close. */
  syncLoomdMigrationScrollbackRetention(pending: readonly LoomdMigrationManifest[]): void {
    syncLoomdMigrationScrollbackRetention(this[loomdSourceExportContext], pending)
  }

  /** Verify snapshot bytes against the signed manifest so changed buffers cannot be transferred. */
  readLoomdMigrationSourceSnapshotChunk(
    manifest: LoomdMigrationManifest,
    ref: string,
    offset: number
  ): { bytesBase64: string; totalBytes: number; eof: boolean } {
    assertLoomdMigrationManifestDigest(manifest)
    const descriptor: LoomdMigrationTerminalScrollbackSnapshot | undefined =
      manifest.payload.dormantState?.terminalScrollbackSnapshots?.find((entry) => entry.ref === ref)
    if (!descriptor) {
      throw new Error('loomd_migration_source_snapshot_unknown')
    }
    const runtime = this[loomdSourceExportContext]
    return readLoomdMigrationSourceScrollbackChunk({
      state: runtime.state,
      descriptor,
      retained: [...runtime.retainedScrollbackRefsByMigrationId.values()].some((refs) =>
        refs.has(ref)
      ),
      offset,
      length: LOOMD_MIGRATION_SCROLLBACK_CHUNK_BYTES,
      storage: runtime.terminalScrollbackSnapshotStorage
    })
  }
}
