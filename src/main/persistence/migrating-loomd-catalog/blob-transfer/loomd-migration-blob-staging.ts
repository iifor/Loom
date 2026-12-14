// The manifest omits blobs; descriptor filenames make staged uploads resumable after restart.
import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  LOOMD_MIGRATION_BLOB_KINDS,
  assertLoomdMigrationBlobSet,
  decodeLoomdMigrationBlobChunk,
  loomdMigrationBlobIdentity,
  parseLoomdMigrationBlobDescriptor,
  sameLoomdMigrationBlob,
  type LoomdMigrationBlobChunkRequest,
  type LoomdMigrationBlobChunkResult,
  type LoomdMigrationBlobDescriptor,
  type LoomdMigrationBlobKind,
  type LoomdMigrationBlobUploadState
} from '../../../../shared/loomd-migration/loomd-migration-blob-transfer'
import type { LoomdMigrationManifest } from '../../../../shared/loomd-migration/loomd-migration-manifest'
import { syncDirectoryDurablySync } from '../../../filesystem/durable-file-write'
import {
  appendLoomdMigrationStagedChunk,
  ensureLoomdMigrationDirectory,
  inspectLoomdMigrationFinalFile,
  linkLoomdMigrationStagedFile,
  loomdMigrationFileMatches,
  loomdMigrationStagedFileSize,
  loomdMigrationStagingDirectory,
  loomdMigrationStagingKey,
  pruneLoomdMigrationKeyedDirectories,
  pruneLoomdMigrationStagingDirectories,
  removeLoomdMigrationStagingDirectory,
  requireStagedLoomdMigrationManifest,
  type LoomdMigrationRequestIdentity
} from './loomd-migration-staged-file'

const RECEIVED_DIRECTORY = 'received'
const STAGED_BLOB_NAME = /^([^.]+)\.([a-f0-9]{64})\.([1-9][0-9]*)\.part$/

type LoomdMigrationBlobName = Pick<LoomdMigrationBlobDescriptor, 'blobKind' | 'key'>

type ReceivedBlobPathResolver = (
  root: string,
  manifest: LoomdMigrationRequestIdentity,
  descriptor: LoomdMigrationBlobName
) => string

const receivedDirectoryPath: ReceivedBlobPathResolver = (root, manifest, descriptor) =>
  join(receivedBlobsDirectory(root, manifest), descriptor.blobKind, descriptor.key)

const RECEIVED_BLOB_DESTINATIONS: Record<LoomdMigrationBlobKind, ReceivedBlobPathResolver> = {
  'terminal-restore-hints': receivedDirectoryPath,
  'shell-history': receivedDirectoryPath,
  'agent-session-records': receivedDirectoryPath,
  'terminal-history': receivedDirectoryPath,
  'automation-run-history': receivedDirectoryPath
}

export function getLoomdMigrationReceivedBlobPath(
  root: string,
  manifest: LoomdMigrationRequestIdentity,
  descriptor: LoomdMigrationBlobName
): string {
  return RECEIVED_BLOB_DESTINATIONS[descriptor.blobKind](root, manifest, descriptor)
}

export function listLoomdMigrationReceivedBlobNames(
  root: string,
  manifest: LoomdMigrationRequestIdentity,
  blobKind: LoomdMigrationBlobKind
): string[] {
  return readDirectory(join(receivedBlobsDirectory(root, manifest), blobKind))
}

export type LoomdMigrationBlobChunkStaging = {
  stagedManifest: LoomdMigrationManifest | null
  root: string
  request: LoomdMigrationBlobChunkRequest
}

export function stageLoomdMigrationBlobChunk(
  args: LoomdMigrationBlobChunkStaging
): LoomdMigrationBlobChunkResult {
  const manifest = requireStagedLoomdMigrationManifest(
    args.stagedManifest,
    args.request,
    'loomd_migration_blob_catalog_not_staged'
  )
  const descriptor = parseLoomdMigrationBlobDescriptor(args.request.blob)
  const bytes = decodeLoomdMigrationBlobChunk(args.request.bytesBase64)
  const staged = stagedBlobDescriptors(args.root, manifest)
  const existing = staged.find(
    (entry) => loomdMigrationBlobIdentity(entry) === loomdMigrationBlobIdentity(descriptor)
  )
  if (existing && !sameLoomdMigrationBlob(existing, descriptor)) {
    // Replacing staged bytes requires abort and restage.
    throw new Error(`loomd_migration_blob_descriptor_conflict:${descriptor.blobKind}`)
  }
  if (!existing) {
    assertLoomdMigrationBlobSet([...staged, descriptor])
  }
  const path = stagedBlobPath(args.root, manifest, descriptor)
  ensureLoomdMigrationDirectory(dirname(path))
  const receivedBytes = appendLoomdMigrationStagedChunk({
    channel: 'blob',
    path,
    offset: args.request.offset,
    bytes,
    byteLength: descriptor.byteLength
  })
  return {
    migrationId: args.request.migrationId,
    manifestSha256: args.request.manifestSha256,
    blobKind: descriptor.blobKind,
    key: descriptor.key,
    receivedBytes
  }
}

export function inspectLoomdMigrationBlobUploads(
  manifest: LoomdMigrationManifest,
  root: string
): LoomdMigrationBlobUploadState[] | undefined {
  const uploads = stagedBlobDescriptors(root, manifest).map((descriptor) => ({
    ...descriptor,
    receivedBytes:
      inspectReceivedBlob(root, manifest, descriptor) === 'matching'
        ? descriptor.byteLength
        : loomdMigrationStagedFileSize(
            stagedBlobPath(root, manifest, descriptor),
            descriptor.byteLength
          )
  }))
  return uploads.length > 0 ? uploads : undefined
}

export function assertLoomdMigrationBlobsReady(
  manifest: LoomdMigrationManifest,
  root: string
): void {
  for (const upload of inspectLoomdMigrationBlobUploads(manifest, root) ?? []) {
    const label = `${upload.blobKind}:${upload.key}`
    const finalStatus = inspectReceivedBlob(root, manifest, upload)
    if (finalStatus === 'conflict') {
      throw new Error(`loomd_migration_blob_destination_conflict:${label}`)
    }
    if (upload.receivedBytes !== upload.byteLength) {
      throw new Error(`loomd_migration_blob_incomplete:${label}`)
    }
    if (
      finalStatus !== 'matching' &&
      !loomdMigrationFileMatches(stagedBlobPath(root, manifest, upload), upload)
    ) {
      throw new Error(`loomd_migration_blob_digest_mismatch:${label}`)
    }
  }
}

/** Verified staged files; call after assertLoomdMigrationBlobsReady in the same synchronous turn. */
export function stagedLoomdMigrationBlobFiles(
  manifest: LoomdMigrationManifest,
  root: string
): { descriptor: LoomdMigrationBlobDescriptor; path: string }[] {
  return stagedBlobDescriptors(root, manifest).map((descriptor) => ({
    descriptor,
    path: stagedBlobPath(root, manifest, descriptor)
  }))
}

/** A blob's verified bytes, staged or already moved to received by an earlier commit attempt. */
export function readLoomdMigrationBlob(
  manifest: LoomdMigrationManifest,
  root: string,
  descriptor: LoomdMigrationBlobDescriptor
): Buffer {
  for (const path of [
    stagedBlobPath(root, manifest, descriptor),
    getLoomdMigrationReceivedBlobPath(root, manifest, descriptor)
  ]) {
    if (loomdMigrationFileMatches(path, descriptor)) {
      return readFileSync(path)
    }
  }
  throw new Error(`loomd_migration_blob_incomplete:${descriptor.blobKind}:${descriptor.key}`)
}

/** Reject missing or extra blobs, including leftovers from another capture. */
export function assertLoomdMigrationBlobSetMatches(
  manifest: LoomdMigrationManifest,
  root: string,
  expected: readonly LoomdMigrationBlobDescriptor[]
): void {
  assertLoomdMigrationBlobSet(expected)
  const wanted = new Map(expected.map((entry) => [loomdMigrationBlobIdentity(entry), entry]))
  const staged = stagedBlobDescriptors(root, manifest)
  const stagedIds = new Set(staged.map(loomdMigrationBlobIdentity))
  for (const descriptor of staged) {
    const match = wanted.get(loomdMigrationBlobIdentity(descriptor))
    if (!match || !sameLoomdMigrationBlob(match, descriptor)) {
      throw blobSetMismatch(descriptor)
    }
  }
  for (const identity of receivedBlobIdentities(root, manifest)) {
    if (!wanted.has(identity)) {
      throw new Error('loomd_migration_blob_set_mismatch')
    }
  }
  for (const descriptor of expected) {
    // Previous commit attempts may have moved these bytes to received.
    if (
      !stagedIds.has(loomdMigrationBlobIdentity(descriptor)) &&
      inspectReceivedBlob(root, manifest, descriptor) !== 'matching'
    ) {
      throw blobSetMismatch(descriptor)
    }
  }
}

/** Call assertLoomdMigrationBlobsReady in the same synchronous turn so no chunk can change verified bytes. */
export function commitLoomdMigrationBlobs(manifest: LoomdMigrationManifest, root: string): void {
  const directories = new Set<string>()
  for (const descriptor of stagedBlobDescriptors(root, manifest)) {
    const finalPath = getLoomdMigrationReceivedBlobPath(root, manifest, descriptor)
    ensureLoomdMigrationDirectory(dirname(finalPath))
    linkLoomdMigrationStagedFile({
      stagedPath: stagedBlobPath(root, manifest, descriptor),
      finalPath,
      expected: descriptor,
      conflictError: `loomd_migration_blob_destination_conflict:${descriptor.blobKind}:${descriptor.key}`
    })
    directories.add(dirname(finalPath))
  }
  for (const directory of directories) {
    syncDirectoryDurablySync(directory)
  }
  removeLoomdMigrationStagingDirectory(root, manifest)
}

/** Also remove blobs moved by a commit that never landed. */
export function abortLoomdMigrationBlobs(manifest: LoomdMigrationManifest, root: string): void {
  removeLoomdMigrationStagingDirectory(root, manifest)
  rmSync(receivedBlobsDirectory(root, manifest), { recursive: true, force: true })
}

export function pruneLoomdMigrationBlobStaging(
  stagedManifests: readonly LoomdMigrationManifest[],
  committedMigrations: readonly LoomdMigrationRequestIdentity[],
  root: string
): void {
  pruneLoomdMigrationStagingDirectories(root, stagedManifests)
  pruneLoomdMigrationKeyedDirectories(join(root, RECEIVED_DIRECTORY), [
    ...stagedManifests,
    ...committedMigrations
  ])
}

function blobSetMismatch(descriptor: LoomdMigrationBlobDescriptor): Error {
  return new Error(`loomd_migration_blob_set_mismatch:${descriptor.blobKind}:${descriptor.key}`)
}

function receivedBlobIdentities(root: string, manifest: LoomdMigrationManifest): string[] {
  const received = receivedBlobsDirectory(root, manifest)
  return LOOMD_MIGRATION_BLOB_KINDS.flatMap((blobKind) =>
    readDirectory(join(received, blobKind)).map((key) =>
      loomdMigrationBlobIdentity({ blobKind, key })
    )
  )
}

function stagedBlobDescriptors(
  root: string,
  manifest: LoomdMigrationManifest
): LoomdMigrationBlobDescriptor[] {
  const staging = loomdMigrationStagingDirectory(root, manifest)
  const descriptors: LoomdMigrationBlobDescriptor[] = []
  for (const blobKind of LOOMD_MIGRATION_BLOB_KINDS) {
    for (const name of readDirectory(join(staging, blobKind))) {
      const match = STAGED_BLOB_NAME.exec(name)
      if (!match) {
        continue
      }
      try {
        descriptors.push(
          parseLoomdMigrationBlobDescriptor({
            blobKind,
            key: match[1],
            sha256: match[2],
            byteLength: Number(match[3])
          })
        )
      } catch {
        // Foreign names cannot belong to the staged set.
      }
    }
  }
  return descriptors
}

function readDirectory(path: string): string[] {
  try {
    return readdirSync(path).sort()
  } catch {
    return []
  }
}

function inspectReceivedBlob(
  root: string,
  manifest: LoomdMigrationManifest,
  descriptor: LoomdMigrationBlobDescriptor
): 'absent' | 'matching' | 'conflict' {
  return inspectLoomdMigrationFinalFile(
    getLoomdMigrationReceivedBlobPath(root, manifest, descriptor),
    descriptor
  )
}

function receivedBlobsDirectory(root: string, manifest: LoomdMigrationRequestIdentity): string {
  return join(root, RECEIVED_DIRECTORY, loomdMigrationStagingKey(manifest))
}

function stagedBlobPath(
  root: string,
  manifest: LoomdMigrationManifest,
  descriptor: LoomdMigrationBlobDescriptor
): string {
  return join(
    loomdMigrationStagingDirectory(root, manifest),
    descriptor.blobKind,
    `${descriptor.key}.${descriptor.sha256}.${descriptor.byteLength}.part`
  )
}
