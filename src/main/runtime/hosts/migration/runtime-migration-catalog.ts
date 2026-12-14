import type {
  LoomdMigrationCatalogAbortResult,
  LoomdMigrationCatalogReference,
  LoomdMigrationCatalogReferenceAbortResult,
  LoomdMigrationCatalogState,
  LoomdMigrationManifest
} from '../../../../shared/loomd-migration/loomd-migration-manifest'
import type {
  LoomdMigrationSnapshotChunkRequest,
  LoomdMigrationSnapshotChunkResult
} from '../../../../shared/loomd-migration/loomd-migration-scrollback'
import type {
  LoomdMigrationBlobChunkRequest,
  LoomdMigrationBlobChunkResult,
  LoomdMigrationBlobDescriptor
} from '../../../../shared/loomd-migration/loomd-migration-blob-transfer'
import {
  abortStagedLoomdMigrationCatalogByReferenceDurably,
  abortStagedLoomdMigrationCatalogDurably,
  commitStagedLoomdMigrationCatalogDurably,
  getLoomdMigrationCatalogState,
  stageLoomdMigrationCatalogDurably
} from './loomd-migration-catalog-import'
import { LoomRuntimeWithTerminalTurnStops } from '../../terminal/stop/terminal-turn-stop-request'
import type { RuntimeStore } from '../../construction/runtime-store-contract'

type MigrationStoreKey =
  | 'stageLoomdMigrationCatalog'
  | 'commitStagedLoomdMigrationCatalog'
  | 'stageLoomdMigrationSnapshotChunk'
  | 'stageLoomdMigrationBlobChunk'
  | 'abortStagedLoomdMigrationCatalog'
  | 'abortStagedLoomdMigrationCatalogByReference'
  | 'getLoomdMigrationCatalogState'
  | 'flushPendingOrThrowAsync'

export abstract class LoomRuntimeWithMigrationCatalog extends LoomRuntimeWithTerminalTurnStops {
  async stageLoomdMigrationCatalog(
    manifest: LoomdMigrationManifest,
    options: { signal?: AbortSignal } = {}
  ): Promise<LoomdMigrationCatalogState> {
    return stageLoomdMigrationCatalogDurably({
      store: this.requireMigrationStore('stageLoomdMigrationCatalog', 'flushPendingOrThrowAsync'),
      manifest,
      signal: options.signal
    })
  }

  async commitStagedLoomdMigrationCatalog(
    manifest: LoomdMigrationManifest,
    options: {
      signal?: AbortSignal
      expectedBlobs?: readonly LoomdMigrationBlobDescriptor[]
    } = {}
  ): Promise<LoomdMigrationCatalogState> {
    return commitStagedLoomdMigrationCatalogDurably({
      store: this.requireMigrationStore(
        'commitStagedLoomdMigrationCatalog',
        'flushPendingOrThrowAsync'
      ),
      manifest,
      signal: options.signal,
      expectedBlobs: options.expectedBlobs,
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells,
      onDurableCommit: () => {
        this.invalidateResolvedWorktreeCache()
        this.notifyReposChanged()
      }
    })
  }

  stageLoomdMigrationSnapshotChunk(
    request: LoomdMigrationSnapshotChunkRequest
  ): LoomdMigrationSnapshotChunkResult {
    // SAFETY: The virtual Store may differ from the checked Store; preserve its native failure.
    return this.requireMigrationStore('stageLoomdMigrationSnapshotChunk')
      .stageLoomdMigrationSnapshotChunk!(request)
  }

  stageLoomdMigrationBlobChunk(
    request: LoomdMigrationBlobChunkRequest
  ): LoomdMigrationBlobChunkResult {
    // SAFETY: The virtual Store may differ from the checked Store; preserve its native failure.
    return this.requireMigrationStore('stageLoomdMigrationBlobChunk').stageLoomdMigrationBlobChunk!(
      request
    )
  }

  async abortStagedLoomdMigrationCatalog(
    manifest: LoomdMigrationManifest,
    options: { signal?: AbortSignal } = {}
  ): Promise<LoomdMigrationCatalogAbortResult> {
    return abortStagedLoomdMigrationCatalogDurably({
      store: this.requireMigrationStore(
        'abortStagedLoomdMigrationCatalog',
        'flushPendingOrThrowAsync'
      ),
      manifest,
      signal: options.signal
    })
  }

  async abortStagedLoomdMigrationCatalogByReference(
    reference: LoomdMigrationCatalogReference,
    options: { signal?: AbortSignal } = {}
  ): Promise<LoomdMigrationCatalogReferenceAbortResult> {
    return abortStagedLoomdMigrationCatalogByReferenceDurably({
      store: this.requireMigrationStore(
        'abortStagedLoomdMigrationCatalogByReference',
        'flushPendingOrThrowAsync'
      ),
      reference,
      signal: options.signal
    })
  }

  getLoomdMigrationCatalogState(manifest: LoomdMigrationManifest): LoomdMigrationCatalogState {
    return getLoomdMigrationCatalogState({
      store: this.requireMigrationStore('getLoomdMigrationCatalogState'),
      manifest,
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
    })
  }

  /** Install deferred migrated history after host-shell discovery; unanswered inventory retries on the next catalog query. */
  async installPendingLoomdMigrationShellHistory(): Promise<void> {
    const store = this.store
    // Every daemon start calls this; no pending blobs must cost no inventory.
    if (
      !store?.installPendingLoomdMigrationReceivedBlobs ||
      !store.hasPendingLoomdMigrationShellHistory?.()
    ) {
      return
    }
    // Inventory first to find restart-surviving shells; real worktrees preserve their restored orchestration receipts.
    if (
      this.ptyController?.listProcesses &&
      !(await this.refreshPtyWorktreeRecordsWithControllerInventory([
        ...(await this.getResolvedWorktreeMap()).values()
      ]))
    ) {
      console.warn('[loomd-migration] shell history waits: the terminal inventory did not answer')
      return
    }
    store.installPendingLoomdMigrationReceivedBlobs({
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
    })
  }

  override onPtyExit(
    ...args: Parameters<LoomRuntimeWithTerminalTurnStops['onPtyExit']>
  ): ReturnType<LoomRuntimeWithTerminalTurnStops['onPtyExit']> {
    const worktreeId = this.ptysById.get(args[0])?.worktreeId
    const result = super.onPtyExit(...args)
    if (worktreeId) {
      try {
        this.store?.installDeferredLoomdMigrationShellHistory?.(worktreeId, {
          worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
        })
      } catch (error) {
        console.error('[loomd-migration] installing deferred shell history failed:', error)
      }
    }
    return result
  }

  // Migrated history belongs here; same-id SSH twins never write it.
  private readonly migrationWorktreeHasLiveShells = (worktreeId: string): boolean =>
    this.getLivePtyIdsForWorktree(worktreeId, 'every', undefined, { resolvedConnectionId: null })
      .size > 0

  // Check the captured Store, not a potentially different virtual return.
  private requireMigrationStore(...methods: MigrationStoreKey[]): RuntimeStore {
    const store = this.store
    if (!store || methods.some((method) => typeof store[method] !== 'function')) {
      throw new Error('runtime_unavailable')
    }
    return this.requireStore()
  }
}
