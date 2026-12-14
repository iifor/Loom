/** Subtract earlier migrations' currently retained rows/state; export only additions. Never merge overlapping old source copies over server-owned state. */
import type {
  LoomdDeltaMovePreview,
  LoomdDeltaMoveRow
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import type {
  LoomdMigrationCatalogPayload,
  LoomdMigrationManifest
} from '../../../../shared/loomd-migration/loomd-migration-manifest'
import {
  isRetainedLoomdMigrationSourceCutover,
  type LoomdMigrationSourceCutover
} from '../../../../shared/loomd-migration/loomd-migration-source-cutover'

import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../persistence/loading-store/store'
import { collectLoomdMigrationSourceCatalog } from '../../../persistence/migrating-loomd-catalog/source/catalog/loomd-source-catalog'
import { listLoomdMigrationCutoverChainForTarget } from '../../../persistence/migrating-loomd-catalog/cutover-journals/loomd-migration-cutover-journal'
import {
  createLoomdMigrationManifest,
  loomdMigrationCatalogIds,
  type LoomdMigrationCatalogIds
} from '../../../persistence/migrating-loomd-catalog/source/catalog/loomd-migration-manifest-export'
import type { LoomdMigrationSnapshotSource } from '../transfers/loomd-migration-snapshot-coordinator'
import { collectUntransferredDependentBlockers } from '../../../ssh/targets/ssh-target-loomd-dependents'
import type { LoomdMigrationPreflightStore } from '../../../ssh/targets/ssh-target-loomd-preflight'

export type LoomdDeltaSourceStore = LoomdMigrationPreflightStore & LoomdMigrationSnapshotSource

export function unfinishedLoomdDelta(
  chain: readonly LoomdMigrationSourceCutover[]
): LoomdMigrationSourceCutover | null {
  const head = chain.at(-1)
  return head?.supersedesMigrationId &&
    head.phase !== 'source-retired' &&
    !isRetainedLoomdMigrationSourceCutover(head)
    ? head
    : null
}

export function committedLoomdMigrationChain(
  chain: readonly LoomdMigrationSourceCutover[]
): LoomdMigrationSourceCutover[] {
  return (unfinishedLoomdDelta(chain) ? chain.slice(0, -1) : chain).filter(
    (cutover) => cutover.phase === 'destination-committed' || cutover.phase === 'source-retired'
  )
}

export function loomdDeltaSourceStore(
  store: Store,
  target: SshTarget,
  moved: readonly LoomdMigrationSourceCutover[],
  /** Older interrupted deltas may still include server-owned groups. */
  journaled?: LoomdMigrationManifest
): LoomdDeltaSourceStore {
  const ids = loomdMigrationCatalogIds(moved.map((cutover) => cutover.manifest.payload))
  // Never move projects/groups already owned through earlier links.
  const linked = moved.flatMap((cutover) => cutover.linkedRepositoryIds ?? [])
  const linkedGroups = moved.flatMap((cutover) => cutover.linkedProjectGroupIds ?? [])
  const linkedFolders = moved.flatMap((cutover) => cutover.linkedFolderWorkspaceIds ?? [])
  // New rows reference server-owned groups; exporting retained copies could overwrite newer server edits.
  const serverGroups = new Set([...ids.projectGroupIds, ...linkedGroups])
  const exported = new Set(journaled?.payload.projectGroups.map((group) => group.id))
  return loomdSourceStoreWithout(
    store,
    target,
    {
      ...ids,
      repositoryIds: new Set([...ids.repositoryIds, ...linked]),
      folderWorkspaceIds: new Set([...ids.folderWorkspaceIds, ...linkedFolders]),
      projectGroupIds: serverGroups
    },
    moved.at(-1)?.destinationEnvironmentId,
    new Set([...serverGroups].filter((id) => !exported.has(id)))
  )
}

export function loomdSourceStoreWithout(
  store: Store,
  target: SshTarget,
  owned: LoomdMigrationCatalogIds,
  destinationEnvironmentId: string | undefined,
  /** Groups the server's record wins for: never exported, even while a moving row sits in one. */
  serverGroupIds: ReadonlySet<string> = new Set()
): LoomdDeltaSourceStore {
  const ownedNow = createLoomdMigrationManifest(store, target, {
    destinationEnvironmentId,
    onlyCatalog: owned
  })
  const view = store.createLoomdMigrationDeltaView(ownedNow)
  return {
    ...view,
    serverOwnedProjectGroupIds: serverGroupIds,
    getSshTarget: (id) => store.getSshTarget(id),
    getSshRemotePtyLeases: (id) => store.getSshRemotePtyLeases(id),
    readLoomdMigrationSourceSnapshotChunk: (...args) =>
      store.readLoomdMigrationSourceSnapshotChunk(...args)
  }
}

export type LoomdDeltaMovePlan = LoomdDeltaMovePreview & {
  manifest: LoomdMigrationManifest
  moved: LoomdMigrationSourceCutover[]
  head: LoomdMigrationSourceCutover
  resumes: LoomdMigrationSourceCutover | null
  source: LoomdDeltaSourceStore
}

export function planLoomdDeltaMove(
  userDataPath: string,
  store: Store,
  target: SshTarget,
  options: { migrationId?: string; now?: () => Date } = {}
): LoomdDeltaMovePlan {
  const environmentId = target.loomdFence?.environmentId
  if (!environmentId || !target.loomdFence?.sourceChangedAt) {
    throw new Error('loomd_delta_not_changed')
  }
  const chain = listLoomdMigrationCutoverChainForTarget(userDataPath, target.id)
  const resumes = unfinishedLoomdDelta(chain)
  const moved = committedLoomdMigrationChain(chain)
  const head = chain.at(resumes ? -2 : -1)
  if (
    !head ||
    !isRetainedLoomdMigrationSourceCutover(head) ||
    moved.at(-1)?.migrationId !== head.migrationId
  ) {
    throw new Error('loomd_delta_no_retained_migration')
  }
  const source = loomdDeltaSourceStore(store, target, moved, resumes?.manifest)
  const manifest =
    resumes?.manifest ??
    createLoomdMigrationManifest(source, target, {
      migrationId: options.migrationId,
      now: options.now,
      destinationEnvironmentId: environmentId
    })
  const current = collectLoomdMigrationSourceCatalog(store, target)
  return {
    sshTargetId: target.id,
    environmentId,
    added: catalogRows(manifest.payload),
    notReflected: notReflected(
      current,
      moved.map((cutover) => cutover.manifest.payload)
    ),
    blockers: collectUntransferredDependentBlockers(source, manifest),
    manifest,
    moved,
    head,
    resumes,
    source
  }
}

function catalogRows(catalog: LoomdMigrationCatalogPayload): LoomdDeltaMoveRow[] {
  return [
    ...catalog.repositories.map((row) => ({
      kind: 'repository' as const,
      id: row.id,
      label: row.displayName
    })),
    ...catalog.folderWorkspaces.map((row) => ({
      kind: 'folder-workspace' as const,
      id: row.id,
      label: row.name
    })),
    ...catalog.projectGroups.map((row) => ({
      kind: 'project-group' as const,
      id: row.id,
      label: row.name
    }))
  ]
}

/** Rows earlier migrations moved that an older build has since changed or removed. */
function notReflected(
  current: LoomdMigrationCatalogPayload,
  movedPayloads: readonly LoomdMigrationCatalogPayload[]
): LoomdDeltaMovePreview['notReflected'] {
  const latestMoved = new Map<string, { row: LoomdDeltaMoveRow; identity: string }>()
  for (const payload of movedPayloads) {
    for (const row of catalogRows(payload)) {
      latestMoved.set(`${row.kind}:${row.id}`, { row, identity: identityOf(payload, row) })
    }
  }
  const currentByKey = new Map(
    catalogRows(current).map((row) => [`${row.kind}:${row.id}`, identityOf(current, row)])
  )
  const edited: LoomdDeltaMoveRow[] = []
  const removed: LoomdDeltaMoveRow[] = []
  for (const [key, moved] of latestMoved) {
    const identity = currentByKey.get(key)
    if (identity === undefined) {
      removed.push(moved.row)
    } else if (identity !== moved.identity) {
      edited.push(moved.row)
    }
  }
  return { edited, removed }
}

function identityOf(catalog: LoomdMigrationCatalogPayload, row: LoomdDeltaMoveRow): string {
  switch (row.kind) {
    case 'repository': {
      const repo = catalog.repositories.find((entry) => entry.id === row.id)
      return `${repo?.path}\0${repo?.displayName}`
    }
    case 'folder-workspace': {
      const folder = catalog.folderWorkspaces.find((entry) => entry.id === row.id)
      return `${folder?.folderPath}\0${folder?.name}`
    }
    case 'project-group':
      return catalog.projectGroups.find((entry) => entry.id === row.id)?.name ?? ''
  }
}
