/** Read-only export preflight: catalog rows and representable dormant state can migrate; ownership, live leases and untransferred dependencies block. */
import { isLiveSshPtyLease } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../persistence/loading-store/store'
import type {
  LoomdMigrationBlocker,
  LoomdMigrationPreflight
} from '../../../shared/loomd-migration/loomd-migration-preflight'
import {
  createLoomdMigrationManifest,
  type LoomdMigrationExportStore
} from '../../persistence/migrating-loomd-catalog/source/catalog/loomd-migration-manifest-export'
import {
  collectTargetCatalogBlockers,
  resolveLoomdPreflightTarget
} from './ssh-target-loomd-claims'
import { collectUntransferredDependentBlockers } from './ssh-target-loomd-dependents'
import {
  preservesLoomdMigrationBridgedPanes,
  type LoomdMigrationPaneLeasePredicate
} from '../migration-source/loomd-migration-bridged-panes'

export type LoomdMigrationPreflightStore = LoomdMigrationExportStore &
  Pick<
    Store,
    'getSshTarget' | 'getSshRemotePtyLeases' | 'inspectLoomdMigrationUntransferredDependencies'
  >

/** `owner` passes the environment's own fence only when its migration journal is on disk. */
export function preflightLoomdMigrationExport(
  store: LoomdMigrationPreflightStore,
  targetId: string,
  owner?: { environmentId: string; recorded: boolean },
  /** COMPAT(legacy-relay-bridge): leases a bridged proof left running for the bridge. */
  bridgedPtyIds: readonly string[] = []
): LoomdMigrationPreflight {
  const resolved = resolveLoomdPreflightTarget(store, targetId, owner)
  if ('result' in resolved) {
    return resolved.result
  }
  const { target } = resolved
  const blockers: LoomdMigrationBlocker[] = [...collectTargetCatalogBlockers(store, target)]
  const terminalLeases = store
    .getSshRemotePtyLeases(targetId)
    .filter((lease) => isLiveSshPtyLease(lease) && !bridgedPtyIds.includes(lease.ptyId))
    .map(({ ptyId, worktreeId, tabId, leafId, state, updatedAt }) => ({
      ptyId,
      worktreeId,
      tabId,
      leafId,
      state,
      updatedAt
    }))
  if (terminalLeases.length > 0) {
    // A relay PTY cannot move to loomd; its work must finish first.
    blockers.push({
      code: 'loomd_migration_direct_ssh_terminal_leases',
      category: 'live-or-unverifiable',
      terminalLeases
    })
  }
  blockers.push(
    ...collectUntransferredDependentBlockers(store, createLoomdMigrationManifest(store, target))
  )
  return {
    targetId,
    targetLabel: target.label,
    claimable: !blockers.some(isBlockingLoomdMigrationBlocker),
    blockers
  }
}

/** Confirmed Move anyway can leave saved state, but desktop drafts that cannot be left still block. */
export function leaveBehindClearsLoomdMigrationBlockers(
  store: LoomdMigrationPreflightStore & Pick<Store, 'createLoomdMigrationLeaveBehindView'>,
  targetId: string,
  bridgedPtyIds: readonly string[] = [],
  isBridgedPaneLease?: LoomdMigrationPaneLeasePredicate
): boolean {
  const view = store.createLoomdMigrationLeaveBehindView(targetId)
  const preflight = preflightLoomdMigrationExport(
    {
      ...view,
      getSshTarget: (id) => store.getSshTarget(id),
      getSshRemotePtyLeases: (id) => store.getSshRemotePtyLeases(id)
    },
    targetId,
    undefined,
    bridgedPtyIds
  )
  const target = store.getSshTarget(targetId)
  return (
    preflight.claimable &&
    target !== undefined &&
    preservesLoomdMigrationBridgedPanes(
      createLoomdMigrationManifest(view, target).payload,
      store.getSshRemotePtyLeases(targetId),
      bridgedPtyIds,
      isBridgedPaneLease
    )
  )
}

/** Only saved state blocks: a confirmed "Move anyway" may leave it on this desktop. */
export function onlyLeavableLoomdMigrationBlockers(
  blockers: readonly LoomdMigrationBlocker[]
): boolean {
  const blocking = blockers.filter(isBlockingLoomdMigrationBlocker)
  return (
    blocking.length > 0 &&
    blocking.every((blocker) => blocker.code === 'loomd_migration_dependent_state')
  )
}

export function isBlockingLoomdMigrationBlocker(blocker: LoomdMigrationBlocker): boolean {
  return (
    blocker.category !== 'drainable-static-state' &&
    blocker.code !== 'loomd_migration_saved_port_forwards'
  )
}
