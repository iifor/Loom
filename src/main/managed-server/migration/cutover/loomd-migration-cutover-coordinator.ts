/** Keep source authority until durable destination commit. Verify the fenced export before stage/commit; resolve lost replies by catalog reads and persist journal transitions before returning. Never release a committed destination. */
import type {
  LoomdMigrationCatalogAbortResult,
  LoomdMigrationCatalogReference,
  LoomdMigrationCatalogReferenceAbortResult,
  LoomdMigrationCatalogState,
  LoomdMigrationManifest
} from '../../../../shared/loomd-migration/loomd-migration-manifest'
import type {
  LoomdMigrationSnapshotChunkRequest,
  LoomdMigrationSnapshotChunkResult
} from '../../../../shared/loomd-migration/loomd-migration-scrollback'
import type {
  LoomdMigrationBlobChunkRequest,
  LoomdMigrationBlobChunkResult
} from '../../../../shared/loomd-migration/loomd-migration-blob-transfer'
import type {
  LoomdMigrationSourceCutover,
  LoomdMigrationSourceCutoverPhase
} from '../../../../shared/loomd-migration/loomd-migration-source-cutover'
import { resolveDurableLoomdCatalogMutation } from './loomd-catalog-durable-mutation'
import { LOOMD_MIGRATION_DESTINATION_UNSUPPORTED } from '../catalog/loomd-migration-request'
import { loomdMigrationRequestFits } from '../catalog/loomd-migration-request-budget'
import { computeLoomdMigrationManifestSha256 } from '../../../loomd/migration/loomd-migration-manifest-digest'
import {
  listLoomdMigrationSourceCutovers,
  writeLoomdMigrationSourceCutover
} from '../../../persistence/migrating-loomd-catalog/cutover-journals/loomd-migration-cutover-journal'
import type { LoomdMigrationSourceCutoverPort } from './loomd-migration-source'
import {
  transferLoomdMigrationSnapshots,
  type LoomdMigrationSnapshotSource
} from '../transfers/loomd-migration-snapshot-coordinator'
import {
  exportedLoomdMigrationBlobSource,
  transferLoomdMigrationBlobs
} from '../transfers/loomd-migration-blob-coordinator'
import type { LoomdMigrationExportedBlob } from '../../../persistence/migrating-loomd-catalog/source/catalog/loomd-migration-manifest-export'
import type { LoomdMigrationPreflightStore } from '../../../ssh/targets/ssh-target-loomd-preflight'
import { sshRelayMigrationCutoverPort } from '../../../ssh/migration-source/loomd-migration-ssh-relay-source'
import type { SshTargetLoomdClaims } from '../../../ssh/targets/ssh-target-loomd-claims'

export type LoomdMigrationDestinationCatalog = {
  readState: (manifest: LoomdMigrationManifest) => Promise<LoomdMigrationCatalogState>
  stage: (manifest: LoomdMigrationManifest) => Promise<LoomdMigrationCatalogState>
  commit: (manifest: LoomdMigrationManifest) => Promise<LoomdMigrationCatalogState>
  abort: (manifest: LoomdMigrationManifest) => Promise<LoomdMigrationCatalogAbortResult>
  /** Use identity-only abort when the journal's full manifest cannot fit a request. */
  abortByReference: (
    manifest: LoomdMigrationCatalogReference
  ) => Promise<LoomdMigrationCatalogReferenceAbortResult>
  stageChunk: (
    request: LoomdMigrationSnapshotChunkRequest
  ) => Promise<LoomdMigrationSnapshotChunkResult>
  /** Read fresh before blobs are sent: each blob kind needs its own capability. */
  readCapabilities: () => Promise<readonly string[]>
  stageBlobChunk: (
    request: LoomdMigrationBlobChunkRequest
  ) => Promise<LoomdMigrationBlobChunkResult>
}

export type LoomdMigrationCutoverContext = {
  userDataPath: string
  store: LoomdMigrationPreflightStore & LoomdMigrationSnapshotSource
  claims: SshTargetLoomdClaims
  destination: LoomdMigrationDestinationCatalog
  /** Rebuild copied stores for each check so concurrent edits remain visible. */
  freshSource?: () => LoomdMigrationPreflightStore
  /** The fenced source; defaults to the relay-era SSH target the journal names. */
  source?: LoomdMigrationSourceCutoverPort
  now?: () => Date
}

function cutoverSource(context: LoomdMigrationCutoverContext): LoomdMigrationSourceCutoverPort {
  return context.source ?? sshRelayMigrationCutoverPort(context)
}

export async function stageLoomdMigrationDestination(
  context: LoomdMigrationCutoverContext,
  migrationId: string
): Promise<LoomdMigrationSourceCutover> {
  let cutover = requireCutover(context.userDataPath, migrationId)
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    return cutover
  }
  const blobs = assertSourceUnchanged(context, cutover)
  const { destination } = context
  const read = await destination.readState(cutover.manifest)
  const state =
    read.state === 'committed'
      ? await confirmDurableCommit(destination, cutover.manifest)
      : await resolveDurableLoomdCatalogMutation(
          () => destination.stage(cutover.manifest),
          () => destination.readState(cutover.manifest),
          (observed) => observed.state !== 'absent'
        )
  cutover = recordObservedState(context, cutover, state)
  if (state.state === 'staged') {
    await transferLoomdMigrationSnapshots({
      source: context.store,
      manifest: cutover.manifest,
      state,
      destination: { readState: destination.readState, stageChunk: destination.stageChunk }
    })
    await transferLoomdMigrationBlobs({
      source: exportedLoomdMigrationBlobSource(blobs),
      manifest: cutover.manifest,
      blobs: blobs.map((blob) => blob.descriptor),
      destination: {
        readCapabilities: destination.readCapabilities,
        readState: destination.readState,
        stageChunk: destination.stageBlobChunk
      }
    })
  }
  return cutover
}

export async function commitLoomdMigrationDestination(
  context: LoomdMigrationCutoverContext,
  migrationId: string
): Promise<LoomdMigrationSourceCutover> {
  const staged = await stageLoomdMigrationDestination(context, migrationId)
  if (staged.phase !== 'destination-staged') {
    return staged
  }
  assertSourceUnchanged(context, staged)
  const { destination } = context
  // A lost commit reply may hide success; catalog read decides the next step.
  const state = await resolveDurableLoomdCatalogMutation(
    () => destination.commit(staged.manifest),
    () => destination.readState(staged.manifest),
    (observed) => observed.state === 'committed'
  )
  if (state.state !== 'committed') {
    throw new Error(`loomd_migration_commit_not_committed:${state.state}`)
  }
  return recordObservedState(context, staged, state)
}

export type LoomdMigrationAbortResult =
  | { outcome: 'released'; evidence: 'catalog-absent' | 'destination-unsupported' }
  | { outcome: 'refused'; code: string; reason: string }

/** Release only on proven destination absence; default drops journal/fence, while delta moves retain the fence. */
export async function abortLoomdMigrationCutover(
  context: LoomdMigrationCutoverContext,
  migrationId: string,
  release: (cutover: LoomdMigrationSourceCutover) => Promise<void> = (cutover) =>
    cutoverSource(context).releaseFence(cutover)
): Promise<LoomdMigrationAbortResult> {
  const cutover = requireCutover(context.userDataPath, migrationId)
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    return committedRefusal()
  }
  const { destination } = context
  // Older journals can hold oversized manifests, and rolled-back builds drop unknown fields from newer manifests;
  // identity-only abort must still release them.
  if (
    !loomdMigrationRequestFits({ manifest: cutover.manifest }) ||
    !manifestDigestMatches(cutover.manifest)
  ) {
    const aborted = await destination.abortByReference(cutover.manifest)
    if (aborted.state === 'committed') {
      return committedRefusal()
    }
    await release(cutover)
    return { outcome: 'released', evidence: 'catalog-absent' }
  }
  let state: LoomdMigrationCatalogState
  try {
    state = await destination.readState(cutover.manifest)
  } catch (error) {
    // Unsupported proves absence only before any stage could have landed.
    if (isDestinationUnsupported(error) && cutover.phase === 'source-fenced') {
      await release(cutover)
      return { outcome: 'released', evidence: 'destination-unsupported' }
    }
    throw error
  }
  if (state.state !== 'committed') {
    state = await abortWithRecovery(destination, cutover.manifest)
  }
  if (state.state === 'committed') {
    recordObservedState(context, cutover, await confirmDurableCommit(destination, cutover.manifest))
    return committedRefusal()
  }
  if (state.state !== 'absent') {
    throw new Error(`loomd_migration_abort_not_absent:${state.state}`)
  }
  await release(cutover)
  return { outcome: 'released', evidence: 'catalog-absent' }
}

/** Committed reads may be unflushed memory; require the idempotent commit acknowledgement to prove durability. */
export async function confirmDurableCommit(
  destination: LoomdMigrationDestinationCatalog,
  manifest: LoomdMigrationManifest
): Promise<LoomdMigrationCatalogState> {
  const state = await destination.commit(manifest)
  if (state.state !== 'committed') {
    throw new Error(`loomd_migration_commit_not_committed:${state.state}`)
  }
  return state
}

function assertSourceUnchanged(
  context: LoomdMigrationCutoverContext,
  cutover: LoomdMigrationSourceCutover
): LoomdMigrationExportedBlob[] {
  return cutoverSource(context).verifyFence(cutover)
}

/** Persist observed state before returning. */
function recordObservedState(
  context: LoomdMigrationCutoverContext,
  cutover: LoomdMigrationSourceCutover,
  state: LoomdMigrationCatalogState
): LoomdMigrationSourceCutover {
  if (state.state === 'absent') {
    throw new Error('loomd_migration_destination_catalog_absent')
  }
  if (
    state.migrationId !== cutover.migrationId ||
    state.manifestSha256 !== cutover.manifestSha256
  ) {
    throw new Error('loomd_migration_destination_state_mismatch')
  }
  if (
    state.state === 'committed' &&
    (state.receipt.migrationId !== cutover.migrationId ||
      state.receipt.manifestSha256 !== cutover.manifestSha256)
  ) {
    throw new Error('loomd_migration_destination_receipt_mismatch')
  }
  const phase: LoomdMigrationSourceCutoverPhase =
    state.state === 'committed' ? 'destination-committed' : 'destination-staged'
  if (phase === cutover.phase) {
    return cutover
  }
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    // Never regress a proven commit.
    return cutover
  }
  const next: LoomdMigrationSourceCutover = {
    ...cutover,
    phase,
    updatedAt: (context.now ?? (() => new Date()))().toISOString()
  }
  writeLoomdMigrationSourceCutover(context.userDataPath, next)
  return next
}

/** Aborts staging; a failed abort is decided by a re-read, never assumed. */
export async function abortWithRecovery(
  destination: LoomdMigrationDestinationCatalog,
  manifest: LoomdMigrationManifest
): Promise<LoomdMigrationCatalogState> {
  try {
    return await destination.abort(manifest)
  } catch (abortError) {
    try {
      const observed = await destination.readState(manifest)
      if (observed.state === 'committed') {
        return observed
      }
      if (observed.state === 'absent') {
        // Absent reads may predate flush; repeat abort to prove durable absence.
        return await destination.abort(manifest)
      }
    } catch {
      // Keep the original failure and fence while abort remains unverifiable.
    }
    throw abortError
  }
}

function requireCutover(userDataPath: string, migrationId: string): LoomdMigrationSourceCutover {
  const cutover = listLoomdMigrationSourceCutovers(userDataPath).find(
    (entry) => entry.migrationId === migrationId
  )
  if (!cutover) {
    throw new Error('loomd_migration_source_cutover_not_found')
  }
  return cutover
}

function committedRefusal(): LoomdMigrationAbortResult {
  return {
    outcome: 'refused',
    code: 'loomd_migration_committed_source_cannot_be_released',
    reason: 'This host’s Loom server already holds this migration; it can only move forward.'
  }
}

function manifestDigestMatches(manifest: LoomdMigrationManifest): boolean {
  const { manifestSha256, ...unsigned } = manifest
  return computeLoomdMigrationManifestSha256(unsigned) === manifestSha256
}

function isDestinationUnsupported(error: unknown): boolean {
  return error instanceof Error && error.message === LOOMD_MIGRATION_DESTINATION_UNSUPPORTED
}
