import { createHash } from 'node:crypto'
import {
  serializeLoomdMigrationValue,
  type LoomdMigrationManifest
} from '../../../shared/loomd-migration/loomd-migration-manifest'
import type { LoomdMigrationSourceCutover } from '../../../shared/loomd-migration/loomd-migration-source-cutover'
import {
  exportLoomdMigrationManifest,
  type LoomdMigrationExportedBlob
} from '../../persistence/migrating-loomd-catalog/source/catalog/loomd-migration-manifest-export'
import { resolveLoomdMigrationFence } from './loomd-migration-source-fence'
import { confirmLoomdMigrationTerminalsUnderFence } from './loomd-migration-terminal-gate'
import { collectUntransferredDependentBlockers } from '../targets/ssh-target-loomd-dependents'
import type { LoomdMigrationPreflightStore } from '../targets/ssh-target-loomd-preflight'

/** Returns the re-read bytes of the blobs the journaled manifest names; unchanged source proves them. */
export function assertLoomdMigrationSourceUnchanged(
  context: { userDataPath: string; store: LoomdMigrationPreflightStore },
  cutover: LoomdMigrationSourceCutover
): LoomdMigrationExportedBlob[] {
  const target = context.store.getSshTarget(cutover.sshTargetId)
  const fence = target ? resolveLoomdMigrationFence(context.userDataPath, target) : null
  if (!target || fence?.state !== 'fenced' || fence.cutover.migrationId !== cutover.migrationId) {
    throw new Error('loomd_migration_source_fence_lost')
  }
  // Re-export with journaled identity/time/destination so only source changes affect comparison.
  const { manifest: current, blobs } = exportLoomdMigrationManifest(context.store, target, {
    migrationId: cutover.migrationId,
    destinationEnvironmentId: cutover.destinationEnvironmentId,
    now: () => new Date(cutover.manifest.createdAt),
    inlineAutomationRuns: cutover.manifest.payload.dormantState?.automationRuns !== undefined
  })
  if (frozenSourceDigest(current) !== frozenSourceDigest(cutover.manifest)) {
    throw new Error('loomd_migration_source_changed')
  }
  if (collectUntransferredDependentBlockers(context.store, cutover.manifest).length > 0) {
    throw new Error('loomd_migration_source_dependencies_present')
  }
  const terminals = confirmLoomdMigrationTerminalsUnderFence(
    context.store,
    target.id,
    cutover.bridgedPtyIds
      ? {
          verdict: 'bridged',
          relayVerdict: 'unverifiable',
          bridgedPtyIds: cutover.bridgedPtyIds,
          hostTerminals: 0
        }
      : { verdict: 'exited', provenPtyIds: cutover.provenPtyIds }
  )
  if (terminals.verdict === 'live' || terminals.verdict === 'unverifiable') {
    throw new Error(`loomd_migration_source_terminals_${terminals.verdict}`)
  }
  return blobs
}

/** Ignore mutable UI layout/focus/routing: the destination gets the journaled view, and tab churn must not invalidate migration. */
function frozenSourceDigest(manifest: LoomdMigrationManifest): string {
  const { manifestSha256: _digest, payload, ...rest } = manifest
  const {
    version: _version,
    workspaceSession: _session,
    clientState: _client,
    // Retention preserves journaled bytes even if their tab closes during transfer.
    terminalScrollbackSnapshots: _snapshots,
    ...dormant
  } = payload.dormantState ?? {}
  // UI-only changes can introduce a dormant payload that export previously omitted as empty.
  const empty = Object.values(dormant).every(
    (value) => value === undefined || (Array.isArray(value) && value.length === 0)
  )
  const frozen = { ...rest, payload: { ...payload, dormantState: empty ? undefined : dormant } }
  return createHash('sha256').update(serializeLoomdMigrationValue(frozen)).digest('hex')
}
