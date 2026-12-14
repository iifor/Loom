import type { LoomdMigrationManifest } from '../../../../shared/loomd-migration/loomd-migration-manifest'
import {
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES,
  REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES
} from '../../../../shared/remote-runtime/remote-runtime-memory-limits'
import { describeOversizedLoomdMigrationPayload } from './loomd-migration-payload-capacity'

/** The largest catalog-request params that still fit the host's sealed inbound frame. */
export const LOOMD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES =
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES - REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES

/** Reject oversized manifest requests before fencing: stage/state/full abort would all exceed the sealed frame and close its socket. */
export function assertLoomdMigrationRequestFits(params: {
  manifest: LoomdMigrationManifest
}): void {
  if (!loomdMigrationRequestFits(params)) {
    throw new Error(
      describeOversizedLoomdMigrationPayload(
        params.manifest.payload,
        LOOMD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES
      )
    )
  }
}

export function loomdMigrationRequestFits(params: { manifest: LoomdMigrationManifest }): boolean {
  return (
    Buffer.byteLength(JSON.stringify(params), 'utf8') <= LOOMD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES
  )
}
