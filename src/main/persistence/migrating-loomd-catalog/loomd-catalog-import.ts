import { MAX_LOOMD_MIGRATION_STAGED_CATALOGS } from '../../../shared/loomd-migration/loomd-migration-staged-catalog-validation'
import { LOOMD_CATALOG_COMMIT_DOMAINS } from './catalog-commit/loomd-catalog-commit-domains'
import { LOOMD_MIGRATION_MANIFEST_VERSION } from '../../../shared/loomd-migration/loomd-migration-manifest-validation'
import type {
  LoomdMigrationCatalogAbortResult,
  LoomdMigrationCatalogReference,
  LoomdMigrationCatalogReferenceAbortResult,
  LoomdMigrationCatalogState,
  LoomdMigrationImportReceipt,
  LoomdMigrationManifest
} from '../../../shared/loomd-migration/loomd-migration-manifest'
import type {
  LoomdMigrationSnapshotChunkRequest,
  LoomdMigrationSnapshotChunkResult
} from '../../../shared/loomd-migration/loomd-migration-scrollback'
import type {
  LoomdMigrationBlobChunkRequest,
  LoomdMigrationBlobChunkResult,
  LoomdMigrationBlobDescriptor
} from '../../../shared/loomd-migration/loomd-migration-blob-transfer'
import type { RepoLifecycleOperations } from '../loading-store/project-catalog/repo-lifecycle-operations'
import type { StoreRuntimeState } from '../loading-store/store-runtime-state'

import { scheduleSave } from '../loading-store/profile-writing/write-scheduling'
import type { WriteSchedulingOperations } from '../loading-store/profile-writing/write-scheduling'
import {
  applyPreparedLoomdMigrationCatalog,
  assertLoomdMigrationReceiptMatchesManifest,
  assertSameLoomdMigrationManifest,
  prepareLoomdMigrationCatalog,
  type PreparedLoomdMigrationCatalog
} from './catalog-commit/loomd-catalog-records'
import {
  expireLoomdMigrationStages,
  findLoomdMigrationImportReceipt,
  isLiveLoomdMigrationStage,
  recordLoomdMigrationCommitWriteGeneration,
  recordLoomdMigrationImportReceipt,
  type LoomdMigrationCommitGenerationRuntime
} from './catalog-commit/loomd-catalog-receipt-ledger'
import {
  abortLoomdMigrationSnapshots,
  assertLoomdMigrationSnapshotsReady,
  commitLoomdMigrationSnapshots,
  inspectLoomdMigrationSnapshotUploads,
  pruneLoomdMigrationSnapshotStaging,
  stageLoomdMigrationSnapshotChunk
} from './terminal-history/loomd-scrollback-snapshot-transfer'
import {
  abortLoomdMigrationBlobs,
  assertLoomdMigrationBlobSetMatches,
  assertLoomdMigrationBlobsReady,
  commitLoomdMigrationBlobs,
  inspectLoomdMigrationBlobUploads,
  pruneLoomdMigrationBlobStaging,
  stageLoomdMigrationBlobChunk
} from './blob-transfer/loomd-migration-blob-staging'
import { withStagedAutomationRunHistory } from './catalog-commit/loomd-staged-automation-run-history'
import { assertLoomdMigrationBlobContentsValid } from './blob-transfer/loomd-migration-blob-installers'
import {
  abortLoomdMigrationCatalogByReference,
  committedMigrations,
  stagedManifests
} from './catalog-commit/loomd-catalog-reference-abort'

type LoomdCatalogImportRuntime = LoomdMigrationCommitGenerationRuntime &
  Pick<StoreRuntimeState, 'state' | 'terminalScrollbackSnapshotStorage' | 'loomdMigrationBlobRoot'>

const loomdCatalogImportContext = Symbol('LoomdCatalogImportPersistence')
type LoomdCatalogImportContext = {
  runtime: LoomdCatalogImportRuntime
  repos: RepoLifecycleOperations
  scheduling: WriteSchedulingOperations
}

// Manifests arrive parsed; the RPC boundary verified the digest over the bytes as sent.

export class LoomdCatalogImportPersistence {
  readonly [loomdCatalogImportContext]: LoomdCatalogImportContext

  constructor(
    runtime: LoomdCatalogImportRuntime,
    repos: RepoLifecycleOperations,
    scheduling: WriteSchedulingOperations
  ) {
    this[loomdCatalogImportContext] = { runtime, repos, scheduling }
  }

  stageLoomdMigrationCatalog(
    manifest: LoomdMigrationManifest,
    options: { now?: () => Date } = {}
  ): LoomdMigrationCatalogState {
    const context = this[loomdCatalogImportContext]
    const now = options.now ?? (() => new Date())
    if (expireLoomdMigrationStages(context.runtime.state, now().getTime())) {
      scheduleSave(context.scheduling, ['loomdMigrationStagedCatalogs'])
    }
    pruneLoomdMigrationSnapshotStaging(
      stagedManifests(context.runtime.state),
      context.runtime.terminalScrollbackSnapshotStorage
    )
    pruneLoomdMigrationBlobStaging(
      stagedManifests(context.runtime.state),
      committedMigrations(context.runtime.state),
      context.runtime.loomdMigrationBlobRoot
    )
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed') {
      return current
    }
    prepareLoomdMigrationCatalog(manifest, context.runtime.state)
    if (current.state === 'staged') {
      return current
    }
    const staged = context.runtime.state.loomdMigrationStagedCatalogs ?? []
    if (staged.length >= MAX_LOOMD_MIGRATION_STAGED_CATALOGS) {
      throw new Error('loomd_migration_staging_capacity_exceeded')
    }
    const stagedAt = now().toISOString()
    context.runtime.state.loomdMigrationStagedCatalogs = [
      ...staged,
      {
        version: LOOMD_MIGRATION_MANIFEST_VERSION,
        manifest: structuredClone(manifest),
        stagedAt
      }
    ]
    scheduleSave(context.scheduling, ['loomdMigrationStagedCatalogs'])
    return stagedCatalogState(manifest, stagedAt, context.runtime)
  }

  stageLoomdMigrationSnapshotChunk(
    request: LoomdMigrationSnapshotChunkRequest
  ): LoomdMigrationSnapshotChunkResult {
    const context = this[loomdCatalogImportContext]
    return stageLoomdMigrationSnapshotChunk({
      stagedManifest:
        stagedManifests(context.runtime.state).find(
          (manifest) => manifest.migrationId === request.migrationId
        ) ?? null,
      storage: context.runtime.terminalScrollbackSnapshotStorage,
      request
    })
  }

  stageLoomdMigrationBlobChunk(
    request: LoomdMigrationBlobChunkRequest
  ): LoomdMigrationBlobChunkResult {
    const context = this[loomdCatalogImportContext]
    return stageLoomdMigrationBlobChunk({
      stagedManifest:
        stagedManifests(context.runtime.state).find(
          (manifest) => manifest.migrationId === request.migrationId
        ) ?? null,
      root: context.runtime.loomdMigrationBlobRoot,
      request
    })
  }

  /** Omitted expectedBlobs preserves older senders' commit behavior. */
  commitStagedLoomdMigrationCatalog(
    manifest: LoomdMigrationManifest,
    options: { now?: () => Date; expectedBlobs?: readonly LoomdMigrationBlobDescriptor[] } = {}
  ): LoomdMigrationCatalogState {
    const context = this[loomdCatalogImportContext]
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed') {
      return current
    }
    if (current.state !== 'staged') {
      throw new Error('loomd_migration_catalog_not_staged')
    }
    const blobRoot = context.runtime.loomdMigrationBlobRoot
    assertLoomdMigrationSnapshotsReady(manifest, context.runtime.terminalScrollbackSnapshotStorage)
    if (options.expectedBlobs) {
      assertLoomdMigrationBlobSetMatches(manifest, blobRoot, options.expectedBlobs)
    }
    assertLoomdMigrationBlobsReady(manifest, blobRoot)
    assertLoomdMigrationBlobContentsValid(manifest, blobRoot)
    const prepared = prepareLoomdMigrationCatalog(
      withStagedAutomationRunHistory(manifest, blobRoot),
      context.runtime.state
    )
    commitLoomdMigrationSnapshots(manifest, context.runtime.terminalScrollbackSnapshotStorage)
    commitLoomdMigrationBlobs(manifest, blobRoot)
    const receipt = commitPreparedCatalog(context, manifest, prepared, options.now)
    const generationBefore = context.runtime.writeGeneration
    scheduleSave(context.scheduling, LOOMD_CATALOG_COMMIT_DOMAINS)
    recordLoomdMigrationCommitWriteGeneration(context.runtime, manifest, generationBefore)
    return committedCatalogState(receipt)
  }

  abortStagedLoomdMigrationCatalog(
    manifest: LoomdMigrationManifest
  ): LoomdMigrationCatalogAbortResult {
    const context = this[loomdCatalogImportContext]
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed' || current.state === 'absent') {
      return { ...current, aborted: false }
    }
    // Staged rows are dormant and unreferenced outside this stage.
    context.runtime.state.loomdMigrationStagedCatalogs = (
      context.runtime.state.loomdMigrationStagedCatalogs ?? []
    ).filter((entry) => entry.manifest.migrationId !== manifest.migrationId)
    abortLoomdMigrationSnapshots(manifest, context.runtime.terminalScrollbackSnapshotStorage)
    abortLoomdMigrationBlobs(manifest, context.runtime.loomdMigrationBlobRoot)
    scheduleSave(context.scheduling, ['loomdMigrationStagedCatalogs'])
    return { ...absentCatalogState(manifest), aborted: true }
  }

  /** Use the stored manifest when the source cannot send one. */
  abortStagedLoomdMigrationCatalogByReference(
    reference: LoomdMigrationCatalogReference
  ): LoomdMigrationCatalogReferenceAbortResult {
    return abortLoomdMigrationCatalogByReference(
      this[loomdCatalogImportContext].runtime.state,
      reference,
      (manifest) => this.abortStagedLoomdMigrationCatalog(manifest)
    )
  }

  getLoomdMigrationCatalogState(manifest: LoomdMigrationManifest): LoomdMigrationCatalogState {
    const context = this[loomdCatalogImportContext]
    return migrationCatalogState(context.runtime, manifest)
  }

  hasStagedLoomdMigrationCatalog(now: number = Date.now()): boolean {
    return (this[loomdCatalogImportContext].runtime.state.loomdMigrationStagedCatalogs ?? []).some(
      (entry) => isLiveLoomdMigrationStage(entry.stagedAt, now)
    )
  }
}

function commitPreparedCatalog(
  context: LoomdCatalogImportContext,
  manifest: LoomdMigrationManifest,
  prepared: PreparedLoomdMigrationCatalog,
  now?: () => Date
): LoomdMigrationImportReceipt {
  applyPreparedLoomdMigrationCatalog(prepared, context.runtime.state, context.repos)
  const receipt: LoomdMigrationImportReceipt = {
    version: LOOMD_MIGRATION_MANIFEST_VERSION,
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256,
    source: structuredClone(manifest.source),
    importedAt: (now ?? (() => new Date()))().toISOString(),
    repositoryIds: prepared.repositories.map((repo) => repo.id),
    projectGroupIds: prepared.projectGroups.map((group) => group.id),
    folderWorkspaceIds: prepared.folderWorkspaces.map((workspace) => workspace.id)
  }
  context.runtime.state.loomdMigrationStagedCatalogs = (
    context.runtime.state.loomdMigrationStagedCatalogs ?? []
  ).filter((entry) => entry.manifest.migrationId !== manifest.migrationId)
  recordLoomdMigrationImportReceipt(context.runtime.state, receipt)
  return receipt
}

function migrationCatalogState(
  runtime: LoomdCatalogImportRuntime,
  manifest: LoomdMigrationManifest
): LoomdMigrationCatalogState {
  const { state } = runtime
  const receipt = findLoomdMigrationImportReceipt(state, manifest)
  if (receipt) {
    assertCommittedReceipt(receipt, manifest)
    return committedCatalogState(receipt)
  }
  const staged = state.loomdMigrationStagedCatalogs?.find(
    (entry) => entry.manifest.migrationId === manifest.migrationId
  )
  if (!staged) {
    return absentCatalogState(manifest)
  }
  assertSameLoomdMigrationManifest(staged.manifest, manifest)
  return stagedCatalogState(manifest, staged.stagedAt, runtime)
}

// A committed receipt stays authoritative even after live rows and snapshots change.
function assertCommittedReceipt(
  receipt: LoomdMigrationImportReceipt,
  manifest: LoomdMigrationManifest
): void {
  if (receipt.manifestSha256 !== manifest.manifestSha256) {
    throw new Error('loomd_migration_id_reused_with_different_manifest')
  }
  assertLoomdMigrationReceiptMatchesManifest(receipt, manifest)
}

function absentCatalogState(manifest: LoomdMigrationManifest): LoomdMigrationCatalogState {
  return {
    state: 'absent',
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256
  }
}

function stagedCatalogState(
  manifest: LoomdMigrationManifest,
  stagedAt: string,
  runtime: LoomdCatalogImportRuntime
): LoomdMigrationCatalogState {
  const snapshotUploads = inspectLoomdMigrationSnapshotUploads(
    manifest,
    runtime.terminalScrollbackSnapshotStorage
  )
  // Omit absent uploads to preserve older hosts' response shape.
  const blobUploads = inspectLoomdMigrationBlobUploads(manifest, runtime.loomdMigrationBlobRoot)
  return {
    state: 'staged',
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256,
    stagedAt,
    ...(snapshotUploads ? { snapshotUploads } : {}),
    ...(blobUploads ? { blobUploads } : {})
  }
}

function committedCatalogState(receipt: LoomdMigrationImportReceipt): LoomdMigrationCatalogState {
  return {
    state: 'committed',
    migrationId: receipt.migrationId,
    manifestSha256: receipt.manifestSha256,
    receipt: structuredClone(receipt)
  }
}
