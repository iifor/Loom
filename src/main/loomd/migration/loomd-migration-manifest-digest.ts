import { createHash } from 'node:crypto'
import {
  loomdMigrationManifestHashInput,
  serializeLoomdMigrationValue,
  type LoomdMigrationManifest
} from '../../../shared/loomd-migration/loomd-migration-manifest'

export function computeLoomdMigrationManifestSha256(
  manifest: Omit<LoomdMigrationManifest, 'manifestSha256'>
): string {
  return createHash('sha256').update(loomdMigrationManifestHashInput(manifest)).digest('hex')
}

/** Hash the received manifest: unknown fields from newer peers are part of its signature. */
export function assertLoomdMigrationManifestDigest(manifest: unknown): void {
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    throw new Error('loomd_migration_manifest_invalid')
  }
  const unsigned = Object.fromEntries(
    Object.entries(manifest).filter(([key]) => key !== 'manifestSha256')
  )
  const digest = createHash('sha256').update(serializeLoomdMigrationValue(unsigned)).digest('hex')
  if (!('manifestSha256' in manifest) || digest !== manifest.manifestSha256) {
    throw new Error('loomd_migration_manifest_digest_mismatch')
  }
}
