// Validate blob contents before commit; install only advertised kinds after durable commit.
import { servesWslMovedPaneHistory } from '../../../loomd/migration/loomd-migration-wsl-destination'
import { readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import type { LoomdMigrationBlobKind } from '../../../../shared/loomd-migration/loomd-migration-blob-transfer'
import type { LoomdMigrationManifest } from '../../../../shared/loomd-migration/loomd-migration-manifest'
import {
  LOOMD_MIGRATION_TERMINAL_RESTORE_HINTS_KEY,
  parseLoomdMigrationTerminalRestoreHintsText,
  type LoomdMigrationTerminalRestoreHint
} from '../../../../shared/loomd-migration/loomd-migration-terminal-restore-hints'
import { syncDirectoryDurablySync } from '../../../filesystem/durable-file-write'
import {
  getLoomdMigrationReceivedBlobPath,
  stagedLoomdMigrationBlobFiles
} from './loomd-migration-blob-staging'
import {
  loomdMigrationStagingKey,
  type LoomdMigrationRequestIdentity
} from './loomd-migration-staged-file'
import {
  assertLoomdMigrationShellHistoryValid,
  installLoomdMigrationShellHistory
} from '../terminal-history/loomd-shell-history-installer'
import {
  assertLoomdMigrationTerminalHistoryValid,
  installLoomdMigrationTerminalHistory
} from '../terminal-history/loomd-terminal-history-installer'
import type {
  LoomdTerminalRestoreHintPlacement,
  LoomdTerminalRestoreHintStore
} from '../terminal-history/loomd-terminal-restore-hint-store'

type LoomdMigrationStagedBlobFile = {
  key: string
  path: string
  manifest: LoomdMigrationManifest
}

type LoomdMigrationBlobContentCheck = (file: LoomdMigrationStagedBlobFile) => void

const UTF8 = new TextDecoder('utf-8', { fatal: true })

const BLOB_CONTENT_CHECKS: Partial<Record<LoomdMigrationBlobKind, LoomdMigrationBlobContentCheck>> =
  {
    'terminal-restore-hints': ({ path }) => {
      parseLoomdMigrationTerminalRestoreHintsText(decodeUtf8(readFileSync(path)))
    },
    'shell-history': ({ key, path, manifest }) => {
      assertLoomdMigrationShellHistoryValid(key, path, manifest.payload)
    },
    'terminal-history': ({ key, path, manifest }) => {
      assertLoomdMigrationTerminalHistoryValid(key, path, manifest)
    }
  }

/** Reject malformed content before commit while the source still owns everything. */
export function assertLoomdMigrationBlobContentsValid(
  manifest: LoomdMigrationManifest,
  root: string
): void {
  for (const { descriptor, path } of stagedLoomdMigrationBlobFiles(manifest, root)) {
    const check = BLOB_CONTENT_CHECKS[descriptor.blobKind]
    if (!check) {
      continue
    }
    try {
      check({ key: descriptor.key, path, manifest })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`loomd_migration_blob_content_invalid:${descriptor.blobKind}:${reason}`)
    }
  }
}

export type LoomdMigrationBlobInstall = {
  migration: LoomdMigrationRequestIdentity
  root: string
  terminalRestoreHints: LoomdTerminalRestoreHintStore
  /** This host's getHistoryRoot(). */
  shellHistoryRoot: string
  /** This host's `getDaemonHistoryDir()`, where its terminals' checkpoints live. */
  terminalHistoryRoot: string
  /** The shell binary a new pane on this host would actually run. */
  paneShellPath: () => string
  /** Defer without runtime evidence: shells surviving a restart could overwrite installed history. */
  worktreeHasLiveShells?: (worktreeId: string) => boolean
  deferredShellHistoryWorktreeIds: Set<string>
  paneWorktreeId: (paneKey: string) => string | null
  /** The workspace's folder on this host, or null when it is not here. */
  workspacePath: (worktreeId: string) => string | null
  now: number
}

/** Retain failed blobs for retry; installed-migration markers prevent consumed hints from reviving. */
export function installLoomdMigrationReceivedBlobs(install: LoomdMigrationBlobInstall): void {
  let firstError: unknown = null
  // Keep failures independent so other blob kinds can still install.
  for (const installKind of [
    installTerminalRestoreHints,
    installShellHistory,
    installTerminalHistory,
    removeImportedAutomationRunHistory
  ]) {
    try {
      installKind(install)
    } catch (error) {
      firstError ??= error
    }
  }
  if (firstError !== null) {
    throw firstError
  }
}

// The durable commit already holds these runs; the blob only served that commit.
function removeImportedAutomationRunHistory(install: LoomdMigrationBlobInstall): void {
  rmSync(
    getLoomdMigrationReceivedBlobPath(install.root, install.migration, {
      blobKind: 'automation-run-history',
      key: 'migration'
    }),
    { force: true }
  )
}

function installTerminalHistory(install: LoomdMigrationBlobInstall): void {
  // Only a WSL host advertises terminal history, so no other destination should hold any.
  if (!servesWslMovedPaneHistory()) {
    return
  }
  installLoomdMigrationTerminalHistory({
    migration: install.migration,
    root: install.root,
    historyRoot: install.terminalHistoryRoot,
    paneWorktreeId: install.paneWorktreeId,
    workspacePath: install.workspacePath,
    now: install.now
  })
}

function installShellHistory(install: LoomdMigrationBlobInstall): void {
  if (!install.worktreeHasLiveShells) {
    return
  }
  installLoomdMigrationShellHistory({
    migration: install.migration,
    root: install.root,
    historyRoot: install.shellHistoryRoot,
    paneShellPath: install.paneShellPath,
    worktreeHasLiveShells: install.worktreeHasLiveShells,
    deferredWorktreeIds: install.deferredShellHistoryWorktreeIds,
    now: install.now
  })
}

function installTerminalRestoreHints(install: LoomdMigrationBlobInstall): void {
  const path = getLoomdMigrationReceivedBlobPath(install.root, install.migration, {
    blobKind: 'terminal-restore-hints',
    key: LOOMD_MIGRATION_TERMINAL_RESTORE_HINTS_KEY
  })
  let bytes: Buffer
  try {
    bytes = readFileSync(path)
  } catch {
    return
  }
  const migrationKey = loomdMigrationStagingKey(install.migration)
  if (!install.terminalRestoreHints.hasInstalledMigration(migrationKey)) {
    try {
      const document = parseLoomdMigrationTerminalRestoreHintsText(decodeUtf8(bytes))
      install.terminalRestoreHints.install(
        { migrationKey, migrationId: install.migration.migrationId },
        placeHints(document.hints, install.paneWorktreeId),
        install.now
      )
    } catch (error) {
      if (!isHintFormatError(error)) {
        throw error
      }
      // Pre-commit validation passed; damaged hints can only fall back to the default folder now.
      console.error(
        `[loomd-migration] dropped unreadable terminal restore hints for ${install.migration.migrationId}:`,
        error
      )
    }
  }
  rmSync(path, { force: true })
  syncDirectoryDurablySync(dirname(path))
}

// Drop hints whose panes have no worktree on this host.
function placeHints(
  hints: readonly LoomdMigrationTerminalRestoreHint[],
  paneWorktreeId: (paneKey: string) => string | null
): LoomdTerminalRestoreHintPlacement[] {
  return hints.flatMap((hint) => {
    const worktreeId = paneWorktreeId(hint.paneKey)
    return worktreeId ? [{ ...hint, worktreeId }] : []
  })
}

function decodeUtf8(bytes: Buffer): string {
  try {
    return UTF8.decode(bytes)
  } catch {
    throw new Error('loomd_migration_terminal_restore_hints_not_utf8')
  }
}

function isHintFormatError(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('loomd_migration_terminal_restore_')
}
