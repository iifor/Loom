import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { LoomdMigrationManifest } from '../../../../shared/loomd-migration/loomd-migration-manifest'
import {
  decodeLoomdMigrationSnapshotChunk,
  type LoomdMigrationSnapshotChunkRequest,
  type LoomdMigrationSnapshotChunkResult,
  type LoomdMigrationSnapshotUploadState,
  type LoomdMigrationTerminalScrollbackSnapshot
} from '../../../../shared/loomd-migration/loomd-migration-scrollback'
import { syncDirectoryDurablySync } from '../../../filesystem/durable-file-write'
import {
  getTerminalScrollbackSnapshotPath,
  getTerminalScrollbackSnapshotRoot,
  type TerminalScrollbackSnapshotStorage
} from '../../../pty/scrollback/terminal-scrollback-snapshots'
import {
  appendLoomdMigrationStagedChunk,
  ensureLoomdMigrationDirectory,
  inspectLoomdMigrationFinalFile,
  linkLoomdMigrationStagedFile,
  loomdMigrationFileMatches,
  loomdMigrationStagedFileSize,
  loomdMigrationStagingDirectory,
  pruneLoomdMigrationStagingDirectories,
  removeLoomdMigrationStagingDirectory,
  requireStagedLoomdMigrationManifest
} from '../blob-transfer/loomd-migration-staged-file'

/** Only the staged manifest's snapshots may receive chunks; retried ranges must match. */
export function stageLoomdMigrationSnapshotChunk(args: {
  stagedManifest: LoomdMigrationManifest | null
  storage: TerminalScrollbackSnapshotStorage
  request: LoomdMigrationSnapshotChunkRequest
}): LoomdMigrationSnapshotChunkResult {
  const manifest = requireStagedLoomdMigrationManifest(
    args.stagedManifest,
    args.request,
    'loomd_migration_snapshot_catalog_not_staged'
  )
  const descriptor = requireDescriptor(manifest, args.request.ref)
  const bytes = decodeLoomdMigrationSnapshotChunk(args.request.bytesBase64)
  ensureLoomdMigrationDirectory(stagingDirectory(args.storage, manifest))
  const acknowledgedOffset = appendLoomdMigrationStagedChunk({
    channel: 'snapshot',
    path: stagedSnapshotPath(args.storage, manifest, descriptor),
    offset: args.request.offset,
    bytes,
    byteLength: descriptor.byteLength
  })
  return {
    migrationId: args.request.migrationId,
    manifestSha256: args.request.manifestSha256,
    ref: args.request.ref,
    acknowledgedOffset
  }
}

export function inspectLoomdMigrationSnapshotUploads(
  manifest: LoomdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): LoomdMigrationSnapshotUploadState[] | undefined {
  const snapshots = manifest.payload.dormantState?.terminalScrollbackSnapshots ?? []
  if (snapshots.length === 0) {
    return undefined
  }
  return snapshots.map((descriptor) => ({
    ...descriptor,
    receivedBytes:
      inspectFinalSnapshot(storage, descriptor) === 'matching'
        ? descriptor.byteLength
        : loomdMigrationStagedFileSize(
            stagedSnapshotPath(storage, manifest, descriptor),
            descriptor.byteLength
          )
  }))
}

export function assertLoomdMigrationSnapshotsReady(
  manifest: LoomdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  for (const upload of inspectLoomdMigrationSnapshotUploads(manifest, storage) ?? []) {
    const finalStatus = inspectFinalSnapshot(storage, upload)
    if (finalStatus === 'conflict') {
      throw new Error(`loomd_migration_snapshot_destination_conflict:${upload.ref}`)
    }
    if (upload.receivedBytes !== upload.byteLength) {
      throw new Error(`loomd_migration_snapshot_incomplete:${upload.ref}`)
    }
    const path =
      finalStatus === 'matching'
        ? getTerminalScrollbackSnapshotPath(upload.ref, storage)
        : stagedSnapshotPath(storage, manifest, upload)
    if (!path || !loomdMigrationFileMatches(path, upload)) {
      throw new Error(`loomd_migration_snapshot_digest_mismatch:${upload.ref}`)
    }
  }
}

export function commitLoomdMigrationSnapshots(
  manifest: LoomdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  const snapshots = manifest.payload.dormantState?.terminalScrollbackSnapshots ?? []
  assertLoomdMigrationSnapshotsReady(manifest, storage)
  const root = getTerminalScrollbackSnapshotRoot(storage)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  for (const descriptor of snapshots) {
    const finalPath = getTerminalScrollbackSnapshotPath(descriptor.ref, storage)
    if (!finalPath) {
      throw new Error('loomd_migration_snapshot_ref_invalid')
    }
    linkLoomdMigrationStagedFile({
      stagedPath: stagedSnapshotPath(storage, manifest, descriptor),
      finalPath,
      expected: descriptor,
      conflictError: `loomd_migration_snapshot_destination_conflict:${descriptor.ref}`
    })
  }
  syncDirectoryDurablySync(root)
  removeLoomdMigrationStagingDirectory(root, manifest)
}

export function abortLoomdMigrationSnapshots(
  manifest: LoomdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  removeLoomdMigrationStagingDirectory(getTerminalScrollbackSnapshotRoot(storage), manifest)
}

export function pruneLoomdMigrationSnapshotStaging(
  stagedManifests: readonly LoomdMigrationManifest[],
  storage: TerminalScrollbackSnapshotStorage
): void {
  pruneLoomdMigrationStagingDirectories(getTerminalScrollbackSnapshotRoot(storage), stagedManifests)
}

function requireDescriptor(
  manifest: LoomdMigrationManifest,
  ref: string
): LoomdMigrationTerminalScrollbackSnapshot {
  const descriptor = manifest.payload.dormantState?.terminalScrollbackSnapshots?.find(
    (entry) => entry.ref === ref
  )
  if (!descriptor) {
    throw new Error('loomd_migration_snapshot_unknown')
  }
  return descriptor
}

function inspectFinalSnapshot(
  storage: TerminalScrollbackSnapshotStorage,
  descriptor: LoomdMigrationTerminalScrollbackSnapshot
): 'absent' | 'matching' | 'conflict' {
  return inspectLoomdMigrationFinalFile(
    getTerminalScrollbackSnapshotPath(descriptor.ref, storage),
    descriptor
  )
}

function stagingDirectory(
  storage: TerminalScrollbackSnapshotStorage,
  manifest: LoomdMigrationManifest
): string {
  return loomdMigrationStagingDirectory(getTerminalScrollbackSnapshotRoot(storage), manifest)
}

function stagedSnapshotPath(
  storage: TerminalScrollbackSnapshotStorage,
  manifest: LoomdMigrationManifest,
  descriptor: LoomdMigrationTerminalScrollbackSnapshot
): string {
  return join(stagingDirectory(storage, manifest), `${descriptor.ref}.${descriptor.sha256}.part`)
}
