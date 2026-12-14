import type {
  LoomdMigrationCatalogAbortResult,
  LoomdMigrationCatalogReference,
  LoomdMigrationCatalogReferenceAbortResult,
  LoomdMigrationCatalogState,
  LoomdMigrationManifest
} from '../../../../shared/loomd-migration/loomd-migration-manifest'
import type { LoomdMigrationBlobDescriptor } from '../../../../shared/loomd-migration/loomd-migration-blob-transfer'
import type { Store } from '../../../persistence/loading-store/store'

/** A moved history waits while a shell runs in its worktree: that shell would overwrite it. */
type WorktreeHasLiveShells = (worktreeId: string) => boolean

type LoomdMigrationCatalogFlushStore = Partial<Pick<Store, 'flushPendingOrThrowAsync'>>
type LoomdMigrationCatalogStageStore = LoomdMigrationCatalogFlushStore &
  Partial<Pick<Store, 'stageLoomdMigrationCatalog'>>
type LoomdMigrationCatalogCommitStore = LoomdMigrationCatalogFlushStore &
  Partial<Pick<Store, 'commitStagedLoomdMigrationCatalog' | 'installLoomdMigrationReceivedBlobs'>>
type LoomdMigrationCatalogAbortStore = LoomdMigrationCatalogFlushStore &
  Partial<Pick<Store, 'abortStagedLoomdMigrationCatalog'>>
type LoomdMigrationCatalogAbortByReferenceStore = LoomdMigrationCatalogFlushStore &
  Partial<Pick<Store, 'abortStagedLoomdMigrationCatalogByReference'>>

export async function stageLoomdMigrationCatalogDurably(args: {
  store: LoomdMigrationCatalogStageStore
  manifest: LoomdMigrationManifest
  signal?: AbortSignal
}): Promise<LoomdMigrationCatalogState> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.stageLoomdMigrationCatalog!(args.manifest)
  await flushMigrationState(args.store, args.signal)
  return result
}

export async function commitStagedLoomdMigrationCatalogDurably(args: {
  store: LoomdMigrationCatalogCommitStore
  manifest: LoomdMigrationManifest
  signal?: AbortSignal
  expectedBlobs?: readonly LoomdMigrationBlobDescriptor[]
  onDurableCommit: () => void
  worktreeHasLiveShells?: WorktreeHasLiveShells
}): Promise<LoomdMigrationCatalogState> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.commitStagedLoomdMigrationCatalog!(
    args.manifest,
    args.expectedBlobs ? { expectedBlobs: args.expectedBlobs } : {}
  )
  await flushMigrationState(args.store, args.signal)
  args.onDurableCommit()
  installReceivedBlobs(args.store, args.manifest, args.worktreeHasLiveShells)
  return result
}

/** After the durable commit, on its retries and state queries; the store load retries too. */
function installReceivedBlobs(
  store: Partial<Pick<Store, 'installLoomdMigrationReceivedBlobs'>>,
  manifest: LoomdMigrationManifest,
  worktreeHasLiveShells: WorktreeHasLiveShells | undefined
): void {
  try {
    store.installLoomdMigrationReceivedBlobs?.(manifest, { worktreeHasLiveShells })
  } catch (error) {
    // The catalog is committed; a failed install keeps its blob for the next retry.
    console.error('[loomd-migration] installing received blobs failed:', error)
  }
}

export async function abortStagedLoomdMigrationCatalogDurably(args: {
  store: LoomdMigrationCatalogAbortStore
  manifest: LoomdMigrationManifest
  signal?: AbortSignal
}): Promise<LoomdMigrationCatalogAbortResult> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.abortStagedLoomdMigrationCatalog!(args.manifest)
  // An already-absent retry may follow an in-memory abort whose flush failed.
  if (result.state === 'absent') {
    await flushMigrationState(args.store, args.signal)
    return { ...result, durableAbsent: true }
  }
  return result
}

export async function abortStagedLoomdMigrationCatalogByReferenceDurably(args: {
  store: LoomdMigrationCatalogAbortByReferenceStore
  reference: LoomdMigrationCatalogReference
  signal?: AbortSignal
}): Promise<LoomdMigrationCatalogReferenceAbortResult> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.abortStagedLoomdMigrationCatalogByReference!(args.reference)
  await flushMigrationState(args.store, args.signal)
  // Either answer is flushed first, so a source that cannot re-send the manifest may act on it.
  return result.state === 'absent'
    ? { ...result, durableAbsent: true }
    : { ...result, durableCommitted: true }
}

export function getLoomdMigrationCatalogState(args: {
  store: Partial<
    Pick<Store, 'getLoomdMigrationCatalogState' | 'installLoomdMigrationReceivedBlobs'>
  >
  manifest: LoomdMigrationManifest
  worktreeHasLiveShells?: WorktreeHasLiveShells
}): LoomdMigrationCatalogState {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.getLoomdMigrationCatalogState!(args.manifest)
  if (result.state === 'committed') {
    installReceivedBlobs(args.store, args.manifest, args.worktreeHasLiveShells)
  }
  return result
}

function flushMigrationState(
  store: LoomdMigrationCatalogFlushStore,
  signal?: AbortSignal
): Promise<void> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  return store.flushPendingOrThrowAsync!({
    signal,
    drainToStableGeneration: false
  })
}
