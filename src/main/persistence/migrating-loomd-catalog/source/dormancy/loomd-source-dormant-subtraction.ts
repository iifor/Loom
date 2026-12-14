import type { LoomdMigrationManifest } from '../../../../../shared/loomd-migration/loomd-migration-manifest'
import type { PersistedState } from '../../../../../shared/loom-profiles/persisted-state-types'
import { subtractLoomdSourceWorktreeMetadata } from '../worktrees/loomd-source-worktree-metadata'
import { subtractLoomdMigrationSourceAutomationState } from '../automations/loomd-source-automation-subtraction'
import { subtractLoomdMigrationSourceWorkspaceSession } from '../sessions/loomd-source-workspace-session-subtraction'
import { subtractLoomdMigrationClientState } from '../clients/loomd-source-client-subtraction'

/** Mutate a delta-view copy only. */
export function subtractLoomdMigrationSourceDormantState(
  state: PersistedState,
  manifest: LoomdMigrationManifest
): void {
  // Include state a downgraded build added even when the manifest had none.
  subtractLoomdSourceWorktreeMetadata(state, manifest)
  subtractLoomdMigrationSourceAutomationState(state, manifest)
  const dormant = manifest.payload.dormantState
  if (!dormant) {
    return
  }
  dormant.worktreeLineage.forEach((entry) => delete state.worktreeLineageById[entry.sourceKey])
  dormant.workspaceLineage.forEach(
    (entry) => delete state.workspaceLineageByChildKey[entry.sourceKey]
  )
  for (const preset of dormant.sparsePresets) {
    const remaining = (state.sparsePresetsByRepo[preset.repoId] ?? []).filter(
      (entry) => entry.id !== preset.id
    )
    if (remaining.length > 0) {
      state.sparsePresetsByRepo[preset.repoId] = remaining
    } else {
      delete state.sparsePresetsByRepo[preset.repoId]
    }
  }
  for (const entry of dormant.retiredWorktreeNames) {
    delete state.retiredWorktreeNamesByRepo?.[entry.repoId]
  }
  subtractLoomdMigrationSourceWorkspaceSession(state, manifest)
  subtractLoomdMigrationClientState(state, manifest)
  // Retain snapshot files: the prior durable profile and rollback evidence can still reference them.
}
