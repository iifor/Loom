/** Finished automation runs travel as one blob; the signed manifest carries only its digest, so run
 * history never bounds the manifest. Format changes require a new capability. */
import type { AutomationRun } from '../automations/history/automation-run'
import type { LoomdMigrationBlobDescriptor } from './loomd-migration-blob-transfer'
import {
  serializeLoomdMigrationValue,
  type LoomdMigrationAutomationRunHistoryRef,
  type LoomdMigrationManifest
} from './loomd-migration-manifest'
import { parseLoomdMigrationCatalogPayload } from './loomd-migration-manifest-validation'
import { requiredRecord } from './loomd-migration-dormant-value-validation'

const LOOMD_MIGRATION_AUTOMATION_RUN_HISTORY_VERSION = 1

/** Canonical, so a re-export of an unchanged source reproduces the journaled digest. */
export function serializeLoomdMigrationAutomationRunHistory(
  runs: readonly AutomationRun[]
): string {
  return serializeLoomdMigrationValue({
    version: LOOMD_MIGRATION_AUTOMATION_RUN_HISTORY_VERSION,
    runs
  })
}

export function loomdMigrationAutomationRunHistoryBlob(
  ref: LoomdMigrationAutomationRunHistoryRef
): LoomdMigrationBlobDescriptor {
  return { blobKind: 'automation-run-history', key: 'migration', ...ref }
}

/** Blobs the manifest itself names; its commit is refused until they are staged. */
export function loomdMigrationManifestBlobs(
  manifest: Pick<LoomdMigrationManifest, 'payload'>
): LoomdMigrationBlobDescriptor[] {
  const ref = manifest.payload.dormantState?.automationRunHistory
  return ref ? [loomdMigrationAutomationRunHistoryBlob(ref)] : []
}

/** The manifest with its runs inline, validated against its own catalog as inline runs would be. */
export function withLoomdMigrationAutomationRunHistory<
  T extends Pick<LoomdMigrationManifest, 'payload'>
>(manifest: T, text: string): T {
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch {
    throw new Error('loomd_migration_automation_run_history_invalid')
  }
  const record = requiredRecord(document, 'loomd_migration_automation_run_history_invalid')
  if (record.version !== LOOMD_MIGRATION_AUTOMATION_RUN_HISTORY_VERSION) {
    throw new Error('loomd_migration_automation_run_history_version_unsupported')
  }
  const { automationRunHistory: _ref, ...dormantState } = manifest.payload.dormantState ?? {}
  return {
    ...manifest,
    payload: parseLoomdMigrationCatalogPayload({
      ...manifest.payload,
      dormantState: { ...dormantState, automationRuns: record.runs }
    })
  }
}
