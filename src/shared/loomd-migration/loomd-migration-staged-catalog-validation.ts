import type { LoomdMigrationStagedCatalog } from './loomd-migration-manifest'
import {
  LOOMD_MIGRATION_MANIFEST_VERSION,
  parseLoomdMigrationManifest
} from './loomd-migration-manifest-validation'
import { isRecord } from './loomd-migration-manifest-fields'

export const MAX_LOOMD_MIGRATION_STAGED_CATALOGS = 4

export function normalizeLoomdMigrationStagedCatalogs(
  value: unknown
): LoomdMigrationStagedCatalog[] {
  if (!Array.isArray(value)) {
    return []
  }
  const staged: LoomdMigrationStagedCatalog[] = []
  const seen = new Set<string>()
  for (let index = value.length - 1; index >= 0; index--) {
    try {
      const entry = parseStagedCatalog(value[index])
      if (!seen.has(entry.manifest.migrationId)) {
        seen.add(entry.manifest.migrationId)
        staged.push(entry)
        if (staged.length === MAX_LOOMD_MIGRATION_STAGED_CATALOGS) {
          break
        }
      }
    } catch {
      // Invalid staging cannot prove fencing; drop it fail-closed.
    }
  }
  // Keep the migration journal runnable in the documented Node 18 rollback slot.
  return staged.reduceRight<LoomdMigrationStagedCatalog[]>((reversed, entry) => {
    reversed.push(entry)
    return reversed
  }, [])
}

function parseStagedCatalog(value: unknown): LoomdMigrationStagedCatalog {
  if (!isRecord(value) || value.version !== LOOMD_MIGRATION_MANIFEST_VERSION) {
    throw new Error('loomd_migration_staged_catalog_invalid')
  }
  const stagedAt = typeof value.stagedAt === 'string' ? value.stagedAt : ''
  if (!Number.isFinite(Date.parse(stagedAt))) {
    throw new Error('loomd_migration_staged_at_invalid')
  }
  return {
    version: LOOMD_MIGRATION_MANIFEST_VERSION,
    manifest: parseLoomdMigrationManifest(value.manifest),
    stagedAt
  }
}
