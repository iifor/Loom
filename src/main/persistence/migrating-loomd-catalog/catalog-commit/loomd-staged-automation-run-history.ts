import {
  loomdMigrationAutomationRunHistoryBlob,
  withLoomdMigrationAutomationRunHistory
} from '../../../../shared/loomd-migration/loomd-migration-automation-run-history'
import type { LoomdMigrationManifest } from '../../../../shared/loomd-migration/loomd-migration-manifest'
import { readLoomdMigrationBlob } from '../blob-transfer/loomd-migration-blob-staging'

/** The manifest signs the history's digest, so its rows import with the catalog or not at all. */
export function withStagedAutomationRunHistory(
  manifest: LoomdMigrationManifest,
  blobRoot: string
): LoomdMigrationManifest {
  const ref = manifest.payload.dormantState?.automationRunHistory
  if (!ref) {
    return manifest
  }
  const descriptor = loomdMigrationAutomationRunHistoryBlob(ref)
  return withLoomdMigrationAutomationRunHistory(
    manifest,
    readLoomdMigrationBlob(manifest, blobRoot, descriptor).toString('utf8')
  )
}
