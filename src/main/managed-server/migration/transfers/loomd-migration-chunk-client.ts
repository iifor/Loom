import { parseLoomdMigrationSnapshotChunkResult } from '../../../../shared/loomd-migration/loomd-migration-scrollback'
import type {
  LoomdMigrationSnapshotChunkRequest,
  LoomdMigrationSnapshotChunkResult
} from '../../../../shared/loomd-migration/loomd-migration-scrollback'

import {
  findUnsupportedMigrationBlobKind,
  loomdMigrationBlobKindUnsupportedBlocker,
  parseLoomdMigrationBlobChunkResult
} from '../../../../shared/loomd-migration/loomd-migration-blob-transfer'

import type {
  LoomdMigrationBlobChunkRequest,
  LoomdMigrationBlobChunkResult
} from '../../../../shared/loomd-migration/loomd-migration-blob-transfer'

import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import type { CatalogRequestOptions } from '../catalog/loomd-migration-request'
import { sendSupportedMigrationRequest } from '../catalog/loomd-migration-request'

export async function stageRemoteLoomdMigrationSnapshotChunk(
  pairingCode: string,
  request: LoomdMigrationSnapshotChunkRequest,
  options: CatalogRequestOptions = {}
): Promise<LoomdMigrationSnapshotChunkResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('loomd_migration_pairing_code_invalid')
  }
  const response = await sendSupportedMigrationRequest(
    pairing,
    'loomd.migration.stageSnapshotChunk',
    request,
    options
  )
  if (!response.ok) {
    throw new Error(`loomd_migration_snapshot_failed:${response.error.message}`)
  }
  return parseLoomdMigrationSnapshotChunkResult(response.result, request)
}

export async function stageRemoteLoomdMigrationBlobChunk(
  pairingCode: string,
  request: LoomdMigrationBlobChunkRequest,
  options: CatalogRequestOptions = {}
): Promise<LoomdMigrationBlobChunkResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('loomd_migration_pairing_code_invalid')
  }
  const response = await sendSupportedMigrationRequest(
    pairing,
    'loomd.migration.stageBlobChunk',
    request,
    options,
    false,
    null,
    // Recheck every request so a downgraded destination cannot stage an unsupported blob kind.
    (capabilities) => {
      const unsupported = findUnsupportedMigrationBlobKind([request.blob], capabilities)
      if (unsupported) {
        throw new Error(loomdMigrationBlobKindUnsupportedBlocker(unsupported))
      }
    }
  )
  if (!response.ok) {
    throw new Error(`loomd_migration_blob_failed:${response.error.message}`)
  }
  return parseLoomdMigrationBlobChunkResult(response.result, request)
}
