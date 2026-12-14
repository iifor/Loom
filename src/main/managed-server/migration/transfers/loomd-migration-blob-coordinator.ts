/** Check every blob kind against destination capabilities before uploading. Resume from staged offsets and confirm lost acknowledgements by re-reading state; never assume delivery or silently omit unsupported data. */
import {
  LOOMD_MIGRATION_BLOB_CHUNK_BYTES,
  type LoomdMigrationBlobChunkRequest,
  type LoomdMigrationBlobChunkResult,
  type LoomdMigrationBlobDescriptor,
  assertLoomdMigrationBlobSet,
  findUnsupportedMigrationBlobKind,
  loomdMigrationBlobIdentity,
  loomdMigrationBlobKindUnsupportedBlocker,
  sameLoomdMigrationBlob
} from '../../../../shared/loomd-migration/loomd-migration-blob-transfer'
import type {
  LoomdMigrationCatalogState,
  LoomdMigrationManifest
} from '../../../../shared/loomd-migration/loomd-migration-manifest'

export type LoomdMigrationBlobSource = {
  /** Return the descriptor's exact hashed bytes at offset, up to maxBytes. */
  readChunk: (
    descriptor: LoomdMigrationBlobDescriptor,
    offset: number,
    maxBytes: number
  ) => Promise<Buffer>
}

export type LoomdMigrationBlobDestination = {
  readCapabilities: () => Promise<readonly string[]>
  readState: (manifest: LoomdMigrationManifest) => Promise<LoomdMigrationCatalogState>
  stageChunk: (request: LoomdMigrationBlobChunkRequest) => Promise<LoomdMigrationBlobChunkResult>
}

/** Serve exported bytes, refusing any descriptor they were not exported as. */
export function exportedLoomdMigrationBlobSource(
  blobs: readonly { descriptor: LoomdMigrationBlobDescriptor; bytes: Buffer }[]
): LoomdMigrationBlobSource {
  return {
    readChunk: async (descriptor, offset, maxBytes) => {
      const blob = blobs.find((entry) => sameLoomdMigrationBlob(entry.descriptor, descriptor))
      if (!blob) {
        throw new Error(`loomd_migration_source_blob_changed:${descriptor.blobKind}`)
      }
      return blob.bytes.subarray(offset, offset + maxBytes)
    }
  }
}

type LoomdMigrationBlobTransfer = {
  source: LoomdMigrationBlobSource
  manifest: LoomdMigrationManifest
  blobs: readonly LoomdMigrationBlobDescriptor[]
  destination: LoomdMigrationBlobDestination
}

type StagedCatalogState = Extract<LoomdMigrationCatalogState, { state: 'staged' }>

export async function transferLoomdMigrationBlobs(
  transfer: LoomdMigrationBlobTransfer
): Promise<void> {
  if (transfer.blobs.length === 0) {
    return
  }
  assertLoomdMigrationBlobSet(transfer.blobs)
  const unsupported = findUnsupportedMigrationBlobKind(
    transfer.blobs,
    await transfer.destination.readCapabilities()
  )
  if (unsupported) {
    throw new Error(loomdMigrationBlobKindUnsupportedBlocker(unsupported))
  }
  const offsets = receivedOffsets(transfer, await readStagedState(transfer))
  for (const blob of transfer.blobs) {
    let offset = offsets.get(loomdMigrationBlobIdentity(blob)) ?? 0
    while (offset < blob.byteLength) {
      const bytes = await transfer.source.readChunk(
        blob,
        offset,
        Math.min(LOOMD_MIGRATION_BLOB_CHUNK_BYTES, blob.byteLength - offset)
      )
      if (
        bytes.length === 0 ||
        bytes.length > LOOMD_MIGRATION_BLOB_CHUNK_BYTES ||
        offset + bytes.length > blob.byteLength
      ) {
        throw new Error(`loomd_migration_source_blob_changed:${blob.blobKind}`)
      }
      const request: LoomdMigrationBlobChunkRequest = {
        migrationId: transfer.manifest.migrationId,
        manifestSha256: transfer.manifest.manifestSha256,
        blob: { ...blob },
        offset,
        bytesBase64: bytes.toString('base64')
      }
      offset = await stageChunkWithRecovery(transfer, request, offset + bytes.length)
    }
  }
  assertAllReceived(transfer, await readStagedState(transfer))
}

async function readStagedState(transfer: LoomdMigrationBlobTransfer): Promise<StagedCatalogState> {
  const state = await transfer.destination.readState(transfer.manifest)
  if (state.state !== 'staged') {
    throw new Error('loomd_migration_blob_catalog_not_staged')
  }
  return state
}

function receivedOffsets(
  transfer: LoomdMigrationBlobTransfer,
  state: StagedCatalogState
): Map<string, number> {
  const wanted = new Map(transfer.blobs.map((blob) => [loomdMigrationBlobIdentity(blob), blob]))
  const offsets = new Map<string, number>()
  for (const upload of state.blobUploads ?? []) {
    const blob = wanted.get(loomdMigrationBlobIdentity(upload))
    // A reused key with different bytes is another capture; restaging would mix them.
    if (!blob || !sameLoomdMigrationBlob(blob, upload)) {
      throw new Error(`loomd_migration_blob_descriptor_conflict:${upload.blobKind}`)
    }
    offsets.set(loomdMigrationBlobIdentity(upload), upload.receivedBytes)
  }
  return offsets
}

function assertAllReceived(transfer: LoomdMigrationBlobTransfer, state: StagedCatalogState): void {
  const received = receivedOffsets(transfer, state)
  for (const blob of transfer.blobs) {
    if (received.get(loomdMigrationBlobIdentity(blob)) !== blob.byteLength) {
      throw new Error(`loomd_migration_blob_transfer_incomplete:${blob.blobKind}`)
    }
  }
}

async function stageChunkWithRecovery(
  transfer: LoomdMigrationBlobTransfer,
  request: LoomdMigrationBlobChunkRequest,
  expectedOffset: number
): Promise<number> {
  try {
    const result = await transfer.destination.stageChunk(request)
    if (result.receivedBytes !== expectedOffset) {
      throw new Error('loomd_migration_blob_ack_invalid')
    }
    return result.receivedBytes
  } catch (error) {
    try {
      const observed = await transfer.destination.readState(transfer.manifest)
      const received =
        observed.state === 'staged'
          ? observed.blobUploads?.find(
              (entry) =>
                loomdMigrationBlobIdentity(entry) === loomdMigrationBlobIdentity(request.blob)
            )?.receivedBytes
          : undefined
      if (received === expectedOffset) {
        return received
      }
    } catch {
      // Unverifiable chunks retain the original failure.
    }
    throw error
  }
}
