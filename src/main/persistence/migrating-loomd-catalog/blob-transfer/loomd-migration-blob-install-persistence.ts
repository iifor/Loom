import { LOOMD_MIGRATION_BLOB_KIND_CONTRACTS } from '../../../../shared/loomd-migration/loomd-migration-blob-transfer'
import type { LoomdMigrationManifest } from '../../../../shared/loomd-migration/loomd-migration-manifest'
import type { PersistedState } from '../../../../shared/loom-profiles/persisted-state-types'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { getDaemonHistoryDir } from '../../../daemon/launch/daemon-launch-paths'
import { getHistoryRoot } from '../../../pty/history/terminal-history-paths'
import type { StoreRuntimeState } from '../../loading-store/store-runtime-state'
import {
  findLoomdMigrationImportReceipt,
  isLoomdMigrationCommitDurable
} from '../catalog-commit/loomd-catalog-receipt-ledger'
import { installLoomdMigrationReceivedBlobs } from './loomd-migration-blob-installers'
import { listLoomdMigrationReceivedBlobNames } from './loomd-migration-blob-staging'
import type { LoomdMigrationRequestIdentity } from './loomd-migration-staged-file'

type LoomdMigrationBlobInstallRuntime = Pick<
  StoreRuntimeState,
  | 'state'
  | 'loomdMigrationBlobRoot'
  | 'loomdTerminalRestoreHints'
  | 'paneShellPath'
  | 'deferredShellHistoryWorktreeIds'
  | 'writeGeneration'
  | 'lastDurableWriteGeneration'
  | 'loomdMigrationCommitWriteGenerations'
>

type ClockOptions = { now?: () => Date }
type InstallOptions = ClockOptions & {
  /** Defer history installation while shells run in its worktree. */
  worktreeHasLiveShells?: (worktreeId: string) => boolean
}

const loomdMigrationBlobInstallContext = Symbol('LoomdMigrationBlobInstallPersistence')
type LoomdMigrationBlobInstallContext = {
  runtime: LoomdMigrationBlobInstallRuntime
}

export class LoomdMigrationBlobInstallPersistence {
  readonly [loomdMigrationBlobInstallContext]: LoomdMigrationBlobInstallContext

  constructor(runtime: LoomdMigrationBlobInstallRuntime) {
    this[loomdMigrationBlobInstallContext] = { runtime }
  }

  /** Wait for durable commit or a restart could lose both the catalog and its consumed blobs. */
  installLoomdMigrationReceivedBlobs(
    manifest: LoomdMigrationManifest,
    options: InstallOptions = {}
  ): void {
    const receipt = findLoomdMigrationImportReceipt(
      this[loomdMigrationBlobInstallContext].runtime.state,
      manifest
    )
    if (receipt?.manifestSha256 !== manifest.manifestSha256) {
      return
    }
    installCommitted(this[loomdMigrationBlobInstallContext].runtime, manifest, options)
  }

  /** Recover interrupted installs; disk-loaded receipts already prove durability. */
  installPendingLoomdMigrationReceivedBlobs(options: InstallOptions = {}): void {
    const { runtime } = this[loomdMigrationBlobInstallContext]
    for (const receipt of [
      ...(runtime.state.loomdMigrationImportReceipts ?? []),
      ...(runtime.state.loomdMigrationEvictedReceipts ?? [])
    ]) {
      try {
        installCommitted(runtime, receipt, options)
      } catch (error) {
        console.error(
          `[loomd-migration] installing received blobs for ${receipt.migrationId} failed:`,
          error
        )
      }
    }
  }

  /** Only the runtime installs pending shell history. */
  hasPendingLoomdMigrationShellHistory(): boolean {
    const { runtime } = this[loomdMigrationBlobInstallContext]
    return [
      ...(runtime.state.loomdMigrationImportReceipts ?? []),
      ...(runtime.state.loomdMigrationEvictedReceipts ?? [])
    ].some((receipt) =>
      listLoomdMigrationReceivedBlobNames(
        runtime.loomdMigrationBlobRoot,
        receipt,
        'shell-history'
      ).some((key) => LOOMD_MIGRATION_BLOB_KIND_CONTRACTS['shell-history'].key.test(key))
    )
  }

  installDeferredLoomdMigrationShellHistory(
    worktreeId: string,
    options: InstallOptions = {}
  ): void {
    const { runtime } = this[loomdMigrationBlobInstallContext]
    if (runtime.deferredShellHistoryWorktreeIds.has(worktreeId)) {
      this.installPendingLoomdMigrationReceivedBlobs(options)
    }
  }

  /** Read without consuming. */
  peekLoomdMigrationTerminalRestoreHint(
    paneKey: string,
    worktreeId: string,
    options: ClockOptions = {}
  ): string | null {
    return this[loomdMigrationBlobInstallContext].runtime.loomdTerminalRestoreHints.peek(
      paneKey,
      worktreeId,
      clock(options)
    )
  }

  /** Consume after spawn, even if it used a different cwd. */
  consumeLoomdMigrationTerminalRestoreHint(paneKey: string, options: ClockOptions = {}): void {
    this[loomdMigrationBlobInstallContext].runtime.loomdTerminalRestoreHints.consume(
      paneKey,
      clock(options)
    )
  }
}

function installCommitted(
  runtime: LoomdMigrationBlobInstallRuntime,
  migration: LoomdMigrationRequestIdentity,
  options: InstallOptions
): void {
  if (!isLoomdMigrationCommitDurable(runtime, migration)) {
    return
  }
  installLoomdMigrationReceivedBlobs({
    migration,
    root: runtime.loomdMigrationBlobRoot,
    terminalRestoreHints: runtime.loomdTerminalRestoreHints,
    shellHistoryRoot: getHistoryRoot(),
    terminalHistoryRoot: getDaemonHistoryDir(),
    paneShellPath: () => runtime.paneShellPath(runtime.state.settings?.terminalDefaultShell),
    worktreeHasLiveShells: options.worktreeHasLiveShells,
    deferredShellHistoryWorktreeIds: runtime.deferredShellHistoryWorktreeIds,
    paneWorktreeId: (paneKey) => findPaneWorktreeId(runtime.state, paneKey),
    workspacePath: (worktreeId) => findWorkspacePath(runtime.state, worktreeId),
    now: clock(options)
  })
}

function clock(options: ClockOptions): number {
  return (options.now ?? (() => new Date()))().getTime()
}

// A git worktree id carries its path; a folder workspace's is on its record.
function findWorkspacePath(state: PersistedState, worktreeId: string): string | null {
  const separator = worktreeId.indexOf('::')
  if (separator > 0) {
    return worktreeId.slice(separator + 2) || null
  }
  return state.folderWorkspaces.find((folder) => folder.id === worktreeId)?.folderPath ?? null
}

// The commit merged the moved session in with its worktree ids unchanged.
function findPaneWorktreeId(state: PersistedState, paneKey: string): string | null {
  const tabId = parsePaneKey(paneKey)?.tabId
  if (!tabId) {
    return null
  }
  const sessions = [state.workspaceSession, ...Object.values(state.workspaceSessionsByHostId ?? {})]
  for (const session of sessions) {
    for (const [worktreeId, tabs] of Object.entries(session?.tabsByWorktree ?? {})) {
      if (tabs.some((tab) => tab.id === tabId)) {
        return worktreeId
      }
    }
  }
  return null
}
