import { parseLoomdMigrationCatalogReferenceAbortResult } from '../../../../shared/loomd-migration/loomd-migration-catalog-state'
import type {
  LoomdMigrationCatalogReference,
  LoomdMigrationCatalogReferenceAbortResult
} from '../../../../shared/loomd-migration/loomd-migration-manifest'
import { LOOMD_MIGRATION_CATALOG_ABORT_BY_REFERENCE_RUNTIME_CAPABILITY } from '../../../../shared/remote-runtime/protocol/loomd-runtime-capabilities'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import {
  LOOMD_MIGRATION_DESTINATION_UNSUPPORTED,
  sendSupportedMigrationRequest,
  type CatalogRequestOptions
} from './loomd-migration-request'

/** Unlike migration-unsupported, this refusal cannot prove no earlier stage exists. */
export const LOOMD_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED =
  'loomd_migration_destination_abort_by_reference_unsupported:Update Loom on this host to cancel this move.'

/** Abort by manifest identity when the full request cannot fit the sealed frame. */
export async function abortRemoteLoomdMigrationCatalogByReference(
  pairingCode: string,
  manifest: LoomdMigrationCatalogReference,
  options: CatalogRequestOptions = {}
): Promise<LoomdMigrationCatalogReferenceAbortResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('loomd_migration_pairing_code_invalid')
  }
  let supportsReference = false
  let response: RuntimeRpcResponse<unknown>
  try {
    response = await sendSupportedMigrationRequest(
      pairing,
      'loomd.migration.abortCatalogByReference',
      { migrationId: manifest.migrationId, manifestSha256: manifest.manifestSha256 },
      options,
      false,
      null,
      (capabilities) => {
        supportsReference = capabilities.includes(
          LOOMD_MIGRATION_CATALOG_ABORT_BY_REFERENCE_RUNTIME_CAPABILITY
        )
        if (!supportsReference) {
          throw new Error(LOOMD_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED)
        }
      }
    )
  } catch (error) {
    // A missing method on a host that advertised it proves nothing about what it staged.
    if (
      supportsReference &&
      error instanceof Error &&
      error.message === LOOMD_MIGRATION_DESTINATION_UNSUPPORTED
    ) {
      throw new Error(LOOMD_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED)
    }
    throw error
  }
  if (!response.ok) {
    throw new Error(`loomd_migration_abort_failed:${response.error.message}`)
  }
  return parseLoomdMigrationCatalogReferenceAbortResult(response.result, manifest)
}
