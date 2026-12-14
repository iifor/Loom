import type { LoomdMigrationManifest } from '../../../../../shared/loomd-migration/loomd-migration-manifest'
import {
  LOOMD_MIGRATION_DEPENDENCY_KINDS,
  type LoomdMigrationDependencyKind
} from '../../../../../shared/loomd-migration/loomd-migration-preflight'
import type { PersistedState } from '../../../../../shared/loom-profiles/persisted-state-types'
import type { TerminalScrollbackSnapshotStorage } from '../../../../pty/scrollback/terminal-scrollback-snapshots'
import {
  inspectLoomdMigrationSourceSessions,
  type LoomdMigrationSourceSessionInspection
} from './loomd-source-session-dependencies'
import {
  collectLoomdMigrationSourceDormantState,
  loomdMigrationLeavesBehind
} from '../dormancy/loomd-source-dormant-state'
import {
  createLoomdMigrationSourceScope,
  loomdMigrationOwnerMatchesScope,
  loomdMigrationPartitionScope,
  type LoomdMigrationSourceScope
} from '../catalog/loomd-source-scope'
import { paneBelongsToTabs } from '../../../../../shared/workspace-session/workspace-session-pane-ownership'

export type LoomdMigrationSourceDependencyCensus = {
  totalCount: number
  counts: Record<LoomdMigrationDependencyKind, number>
  /** Blocker names and remedies where available. */
  names?: Partial<Record<LoomdMigrationDependencyKind, string[]>>
}

export function collectLoomdMigrationUntransferredDependencyCensus(
  state: PersistedState,
  manifest: LoomdMigrationManifest,
  storage?: TerminalScrollbackSnapshotStorage
): LoomdMigrationSourceDependencyCensus {
  const scope = createLoomdMigrationSourceScope({
    source: manifest.source,
    catalog: manifest.payload,
    repos: state.repos
  })
  const sessions = inspectLoomdMigrationSourceSessions(state, {
    hostId: scope.hostId,
    ownerMatches: (ownerKey, partitionHostId) =>
      loomdMigrationOwnerMatchesScope(
        ownerKey,
        loomdMigrationPartitionScope(scope, partitionHostId)
      )
  })
  const dormant = collectLoomdMigrationSourceDormantState(
    state,
    manifest.source,
    manifest.payload,
    storage,
    manifest.destinationEnvironmentId
  )
  const counts: Record<LoomdMigrationDependencyKind, number> = {
    ...dormant.blockedCounts,
    'terminal-lease': state.sshRemotePtyLeases.filter(
      (lease) => lease.targetId === scope.targetId && lease.state !== 'terminated'
    ).length,
    // Retained recoveries can stay behind; the terminal gate still requires exit.
    'terminal-recovery': loomdMigrationLeavesBehind(state, scope.targetId)
      ? 0
      : countTerminalRecoveryState(state, scope, sessions)
  }
  return {
    counts,
    totalCount: LOOMD_MIGRATION_DEPENDENCY_KINDS.reduce((total, kind) => total + counts[kind], 0),
    names: {
      ...(dormant.blockedSessionItems.length > 0
        ? { 'workspace-session': dormant.blockedSessionItems }
        : {}),
      ...(dormant.runningAutomationItems.length > 0
        ? { 'automation-run': dormant.runningAutomationItems }
        : {})
    }
  }
}

// The terminal gate proves recovery leases exited; hook aliases add no independent terminal ownership.
function countTerminalRecoveryState(
  state: PersistedState,
  scope: LoomdMigrationSourceScope,
  sessions: LoomdMigrationSourceSessionInspection
): number {
  return state.migrationUnsupportedPtyEntries.filter(
    (entry) =>
      loomdMigrationOwnerMatchesScope(entry.worktreeId, scope) ||
      (entry.tabId ? sessions.tabIds.has(entry.tabId) : false) ||
      sessions.ptyIds.has(entry.ptyId) ||
      (entry.paneKey ? paneBelongsToTabs(entry.paneKey, sessions.tabIds) : false)
  ).length
}
