// Commit receipts remain authoritative indefinitely; abandoned stages expire.
import { MAX_LOOMD_MIGRATION_IMPORT_RECEIPTS } from '../../../../shared/loomd-migration/loomd-migration-manifest-validation'
import type {
  LoomdMigrationImportReceipt,
  LoomdMigrationManifest
} from '../../../../shared/loomd-migration/loomd-migration-manifest'
import { MAX_LOOMD_MIGRATION_EVICTED_RECEIPTS } from '../../../../shared/loomd-migration/loomd-migration-evicted-receipts'
import type { PersistedState } from '../../../../shared/loom-profiles/persisted-state-types'
import type { StoreRuntimeState } from '../../loading-store/store-runtime-state'
import {
  loomdMigrationStagingKey,
  type LoomdMigrationRequestIdentity
} from '../blob-transfer/loomd-migration-staged-file'

// Allow a week for clients that went offline mid-move.
export const LOOMD_MIGRATION_STAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function findLoomdMigrationImportReceipt(
  state: PersistedState,
  manifest: LoomdMigrationManifest
): LoomdMigrationImportReceipt | undefined {
  const receipt = state.loomdMigrationImportReceipts?.find(
    (entry) => entry.migrationId === manifest.migrationId
  )
  if (receipt) {
    return receipt
  }
  const evicted = state.loomdMigrationEvictedReceipts?.find(
    (entry) => entry.migrationId === manifest.migrationId
  )
  // Rebuild the remaining receipt fields from the manifest.
  return evicted
    ? {
        version: manifest.version,
        migrationId: evicted.migrationId,
        manifestSha256: evicted.manifestSha256,
        source: structuredClone(manifest.source),
        importedAt: evicted.importedAt,
        repositoryIds: manifest.payload.repositories.map((repo) => repo.id),
        projectGroupIds: manifest.payload.projectGroups.map((group) => group.id),
        folderWorkspaceIds: manifest.payload.folderWorkspaces.map((workspace) => workspace.id)
      }
    : undefined
}

/** Compact evicted receipts without losing proof of commit. */
export function recordLoomdMigrationImportReceipt(
  state: PersistedState,
  receipt: LoomdMigrationImportReceipt
): void {
  const receipts = [...(state.loomdMigrationImportReceipts ?? []), receipt]
  const overflow = receipts.length - MAX_LOOMD_MIGRATION_IMPORT_RECEIPTS
  if (overflow > 0) {
    state.loomdMigrationEvictedReceipts = [
      ...(state.loomdMigrationEvictedReceipts ?? []),
      ...receipts.slice(0, overflow).map(({ migrationId, manifestSha256, importedAt }) => ({
        migrationId,
        manifestSha256,
        importedAt
      }))
    ].slice(-MAX_LOOMD_MIGRATION_EVICTED_RECEIPTS)
  }
  state.loomdMigrationImportReceipts = receipts.slice(-MAX_LOOMD_MIGRATION_IMPORT_RECEIPTS)
}

export function isLiveLoomdMigrationStage(stagedAt: string, now: number): boolean {
  return now - Date.parse(stagedAt) < LOOMD_MIGRATION_STAGE_TTL_MS
}

export function expireLoomdMigrationStages(state: PersistedState, now: number): boolean {
  const staged = state.loomdMigrationStagedCatalogs ?? []
  const live = staged.filter((entry) => isLiveLoomdMigrationStage(entry.stagedAt, now))
  if (live.length === staged.length) {
    return false
  }
  state.loomdMigrationStagedCatalogs = live
  return true
}

export type LoomdMigrationCommitGenerationRuntime = Pick<
  StoreRuntimeState,
  'writeGeneration' | 'lastDurableWriteGeneration' | 'loomdMigrationCommitWriteGenerations'
>

/** Call right after the commit's `scheduleSave`; `generationBefore` is read just before it. */
export function recordLoomdMigrationCommitWriteGeneration(
  runtime: LoomdMigrationCommitGenerationRuntime,
  migration: LoomdMigrationRequestIdentity,
  generationBefore: number
): void {
  // Suppressed saves never advance generation; only a disk-loaded receipt can prove durability.
  runtime.loomdMigrationCommitWriteGenerations.set(
    loomdMigrationStagingKey(migration),
    runtime.writeGeneration > generationBefore ? runtime.writeGeneration : Number.POSITIVE_INFINITY
  )
}

/** Require disk durability before consuming blobs a restart might need to retry. */
export function isLoomdMigrationCommitDurable(
  runtime: LoomdMigrationCommitGenerationRuntime,
  migration: LoomdMigrationRequestIdentity
): boolean {
  const key = loomdMigrationStagingKey(migration)
  const required = runtime.loomdMigrationCommitWriteGenerations.get(key)
  if (required === undefined) {
    return true
  }
  if (runtime.lastDurableWriteGeneration < required) {
    return false
  }
  runtime.loomdMigrationCommitWriteGenerations.delete(key)
  return true
}
