import { createHash } from 'node:crypto'
import type { LoomdMigrationCatalogPayload } from '../../../../shared/loomd-migration/loomd-migration-manifest'
import {
  MAX_LOOMD_MIGRATION_FOLDER_WORKSPACES,
  MAX_LOOMD_MIGRATION_REPOSITORIES
} from '../../../../shared/loomd-migration/loomd-migration-manifest-fields'

import {
  isRetainedLoomdMigrationSourceCutover,
  type LoomdMigrationSourceCutover
} from '../../../../shared/loomd-migration/loomd-migration-source-cutover'

import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { getLoomdSshDeployment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../loading-store/store'
import { collectLoomdMigrationSourceCatalog } from '../source/catalog/loomd-source-catalog'
import {
  listLoomdMigrationCutoverChainForTarget,
  writeLoomdMigrationSourceCutover
} from '../cutover-journals/loomd-migration-cutover-journal'

import { loomdMigrationCatalogIds } from '../source/catalog/loomd-migration-manifest-export'
import type { CatalogStore } from '../source/catalog/loomd-source-visibility'

type TargetStore = Pick<Store, 'getSshTargets' | 'updateSshTarget'>

/** Keep the identity-only fingerprint format stable for older builds; timestamps must not create source changes. */
export function loomdCatalogFingerprint(catalog: LoomdMigrationCatalogPayload): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        catalog.repositories.map((repo) => `${repo.id}\0${repo.path}`).sort(),
        catalog.folderWorkspaces.map((folder) => `${folder.id}\0${folder.folderPath}`).sort(),
        catalog.projectGroups.map((group) => group.id).sort()
      ])
    )
    .digest('hex')
}

export function currentLoomdSourceFingerprint(
  store: CatalogStore,
  target: Pick<SshTarget, 'id'>
): string {
  return loomdCatalogFingerprint(collectLoomdMigrationSourceCatalog(store, target))
}

type UnmovedLoomdSourceRows = { repositoryIds: string[]; folderWorkspaceIds: string[] }

/** Delta candidates exclude moved/linked/explicitly kept projects and folders. Group organization alone never represents new server work. */
export function unmovedLoomdSourceRows(
  current: LoomdMigrationCatalogPayload,
  chain: readonly LoomdMigrationSourceCutover[]
): UnmovedLoomdSourceRows {
  const moved = loomdMigrationCatalogIds(chain.map((cutover) => cutover.manifest.payload))
  const repositories = new Set([
    ...moved.repositoryIds,
    ...chain.flatMap((cutover) => [
      ...(cutover.linkedRepositoryIds ?? []),
      ...(cutover.keptRepositoryIds ?? [])
    ])
  ])
  const folders = new Set([
    ...moved.folderWorkspaceIds,
    ...chain.flatMap((cutover) => [
      ...(cutover.linkedFolderWorkspaceIds ?? []),
      ...(cutover.keptFolderWorkspaceIds ?? [])
    ])
  ])
  return {
    repositoryIds: current.repositories.map((row) => row.id).filter((id) => !repositories.has(id)),
    folderWorkspaceIds: current.folderWorkspaces
      .map((row) => row.id)
      .filter((id) => !folders.has(id))
  }
}

function retainedLoomdSourceBaseline(head: LoomdMigrationSourceCutover): string {
  return head.sourceBaselineFingerprint ?? loomdCatalogFingerprint(head.manifest.payload)
}

export function withKeptLoomdSourceRows(
  head: LoomdMigrationSourceCutover,
  unmoved: UnmovedLoomdSourceRows
): LoomdMigrationSourceCutover {
  const keptRepositoryIds = [...(head.keptRepositoryIds ?? []), ...unmoved.repositoryIds]
  const keptFolderWorkspaceIds = [
    ...(head.keptFolderWorkspaceIds ?? []),
    ...unmoved.folderWorkspaceIds
  ]
  // Beyond kept-row bounds, the baseline fingerprint still records explicit reconciliation.
  return keptRepositoryIds.length <= MAX_LOOMD_MIGRATION_REPOSITORIES &&
    keptFolderWorkspaceIds.length <= MAX_LOOMD_MIGRATION_FOLDER_WORKSPACES
    ? { ...head, keptRepositoryIds, keptFolderWorkspaceIds }
    : head
}

type RetainedSourceReview = {
  verdict: 'unchanged' | 'changed'
  unrecordedKeptRows: UnmovedLoomdSourceRows | null
}

/** New rows mark changed only when baseline differs; older explicit-keeps lack row lists and rely on that baseline. */
function reviewRetainedLoomdSource(
  store: CatalogStore,
  target: Pick<SshTarget, 'id'>,
  chain: readonly LoomdMigrationSourceCutover[],
  head: LoomdMigrationSourceCutover
): RetainedSourceReview {
  const current = collectLoomdMigrationSourceCatalog(store, target)
  const unmoved = unmovedLoomdSourceRows(current, chain)
  if (unmoved.repositoryIds.length === 0 && unmoved.folderWorkspaceIds.length === 0) {
    return { verdict: 'unchanged', unrecordedKeptRows: null }
  }
  if (loomdCatalogFingerprint(current) !== retainedLoomdSourceBaseline(head)) {
    return { verdict: 'changed', unrecordedKeptRows: null }
  }
  return { verdict: 'unchanged', unrecordedKeptRows: unmoved }
}

/** At startup, restore generation-matched managed fences and detect retained-source additions. Failed reconciliation leaves state unchanged. */
export async function reconcileManagedLoomdSshTargets(
  userDataPath: string,
  store: CatalogStore & TargetStore,
  now: () => Date = () => new Date()
): Promise<void> {
  try {
    await restoreFencesFromManagedServers(userDataPath, store)
    markChangedRetainedSources(userDataPath, store, now)
  } catch (error) {
    console.warn('[ssh] Could not reconcile managed Loom server hosts:', error)
  }
}

async function restoreFencesFromManagedServers(
  userDataPath: string,
  store: TargetStore
): Promise<void> {
  const targets = new Map(store.getSshTargets().map((target) => [target.id, target]))
  for (const environment of await listEnvironments(userDataPath)) {
    const deployment = getLoomdSshDeployment(environment)
    const target = deployment ? targets.get(deployment.sshTargetId) : undefined
    // Recreated ids identify new registrations; restore fences only for matching generation.
    if (target && !target.loomdFence && target.generation === deployment?.sshTargetGeneration) {
      store.updateSshTarget(target.id, { loomdFence: { environmentId: environment.id } })
    }
  }
}

function markChangedRetainedSources(
  userDataPath: string,
  store: CatalogStore & TargetStore,
  now: () => Date
): void {
  for (const target of store.getSshTargets()) {
    const fence = target.loomdFence
    const chain = fence ? listLoomdMigrationCutoverChainForTarget(userDataPath, target.id) : []
    const head = chain.at(-1)
    if (!fence || !head || fence.environmentId !== head.destinationEnvironmentId) {
      continue
    }
    // Restore an interrupted delta's changed mark so reconnect resumes its journal.
    const interruptedDelta =
      head.supersedesMigrationId !== undefined &&
      (head.phase === 'source-fenced' || head.phase === 'destination-staged')
    const review =
      !interruptedDelta && isRetainedLoomdMigrationSourceCutover(head)
        ? reviewRetainedLoomdSource(store, target, chain, head)
        : null
    const kept = review?.unrecordedKeptRows
      ? withKeptLoomdSourceRows(head, review.unrecordedKeptRows)
      : head
    if (kept !== head) {
      // Record kept rows once so later group edits cannot turn them into new additions.
      writeLoomdMigrationSourceCutover(userDataPath, kept)
    }
    if (fence.sourceChangedAt) {
      // Clear older builds' marks for removals/group edits that delta migration cannot carry (#31523).
      if (review?.verdict === 'unchanged') {
        const { sourceChangedAt: _lifted, ...unmarked } = fence
        store.updateSshTarget(target.id, { loomdFence: unmarked })
      }
      continue
    }
    if (interruptedDelta || review?.verdict === 'changed') {
      store.updateSshTarget(target.id, {
        loomdFence: { ...fence, sourceChangedAt: now().toISOString() }
      })
    }
  }
}
