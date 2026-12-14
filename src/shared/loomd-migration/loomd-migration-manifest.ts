import type { FolderWorkspace } from '../folder-workspaces/folder-workspace-types'
import type { Automation } from '../automations/automation-definition'
import type { AutomationRun } from '../automations/history/automation-run'
import type { LoomdMigrationManifestVersion } from './loomd-migration-manifest-validation'
import type { ProjectGroup } from '../project/groups/project-group-types'
import type { Repo } from '../repository/repo-types'
import type { SparsePreset } from '../worktree/create-types'
import type { WorkspaceLineage, WorktreeLineage } from '../worktree/lineage-types'
import type { WorktreeMeta } from '../worktree/meta-types'
import type { RetiredNameRegistry } from '../worktree/naming/retired-name-registry'
import type { WorkspaceSessionState } from '../workspace-session/workspace-session-state-types'
import type { LoomdMigrationClientStatePayload } from './loomd-migration-client-state'
import type {
  LoomdMigrationSnapshotUploadState,
  LoomdMigrationTerminalScrollbackSnapshot
} from './loomd-migration-scrollback'
import type { LoomdMigrationBlobUploadState } from './loomd-migration-blob-transfer'

import { isRecord } from './loomd-migration-manifest-fields'

/** The relay-era SSH source: on the wire it never carries `kind` (see loomd-migration-source-kind). */
export type LoomdMigrationSshManifestSource = {
  sshTargetId: string
  sshTargetGeneration: number | null
  targetLabel: string
}

/** Explicit desktop WSL project scope prevents destination path inference; generation orders delta moves. */
export type LoomdMigrationLocalWslManifestSource = {
  kind: 'local-wsl'
  distro: string
  /** The distro's registry id, when known: a re-registered distro of the same name is another one. */
  distroGuid?: string
  scopeRepoIds: string[]
  scopeFolderWorkspaceIds: string[]
  generation: number
}

export type LoomdMigrationManifestSource =
  | LoomdMigrationSshManifestSource
  | LoomdMigrationLocalWslManifestSource

export type LoomdMigrationCatalogPayload = {
  repositories: Repo[]
  projectGroups: ProjectGroup[]
  folderWorkspaces: FolderWorkspace[]
  dormantState?: LoomdMigrationDormantStatePayload
}

export type LoomdMigrationDormantWorktreeMeta = {
  sourceKey: string
  worktreeId: string
  meta: WorktreeMeta
}

export type LoomdMigrationDormantWorktreeLineage = {
  sourceKey: string
  worktreeId: string
  lineage: WorktreeLineage
}

export type LoomdMigrationDormantWorkspaceLineage = {
  sourceKey: string
  childWorkspaceKey: string
  lineage: WorkspaceLineage
}

export type LoomdMigrationDormantRetiredNames = {
  repoId: string
  registry: RetiredNameRegistry
}

export type LoomdMigrationDormantRetirementNamespace = {
  sourceNamespaceKeys: string[]
  namespaceKey: string
  registry: RetiredNameRegistry
}

export type LoomdMigrationAutomationRunHistoryRef = {
  sha256: string
  byteLength: number
}

export type LoomdMigrationDormantStatePayload = {
  version: 1
  worktreeMeta: LoomdMigrationDormantWorktreeMeta[]
  worktreeLineage: LoomdMigrationDormantWorktreeLineage[]
  workspaceLineage: LoomdMigrationDormantWorkspaceLineage[]
  sparsePresets: SparsePreset[]
  retiredWorktreeNames: LoomdMigrationDormantRetiredNames[]
  retiredWorktreeNamespaces: LoomdMigrationDormantRetirementNamespace[]
  workspaceSession?: WorkspaceSessionState
  terminalScrollbackSnapshots?: LoomdMigrationTerminalScrollbackSnapshot[]
  automations?: Automation[]
  /** Inline runs, as older desktops send them; never alongside `automationRunHistory`. */
  automationRuns?: AutomationRun[]
  /** Digest of the runs sent as an `automation-run-history` blob, so history never bounds the manifest. */
  automationRunHistory?: LoomdMigrationAutomationRunHistoryRef
  /** Client-owned durable intent projected to the destination authority. */
  clientState?: LoomdMigrationClientStatePayload
}

export type LoomdMigrationManifest = {
  version: LoomdMigrationManifestVersion
  migrationId: string
  createdAt: string
  source: LoomdMigrationManifestSource
  payload: LoomdMigrationCatalogPayload
  /** Destination runtime identity used to re-key desktop routing after commit. */
  destinationEnvironmentId?: string
  manifestSha256: string
}

export type LoomdMigrationImportReceipt = {
  version: LoomdMigrationManifestVersion
  migrationId: string
  manifestSha256: string
  source: LoomdMigrationManifestSource
  importedAt: string
  repositoryIds: string[]
  projectGroupIds: string[]
  folderWorkspaceIds: string[]
}

export type LoomdMigrationStagedCatalog = {
  version: LoomdMigrationManifestVersion
  manifest: LoomdMigrationManifest
  stagedAt: string
}

export type LoomdMigrationCatalogState =
  | {
      state: 'absent'
      migrationId: string
      manifestSha256: string
    }
  | {
      state: 'staged'
      migrationId: string
      manifestSha256: string
      stagedAt: string
      snapshotUploads?: LoomdMigrationSnapshotUploadState[]
      /** Blobs staged so far; absent from hosts without the blob channel. */
      blobUploads?: LoomdMigrationBlobUploadState[]
    }
  | {
      state: 'committed'
      migrationId: string
      manifestSha256: string
      receipt: LoomdMigrationImportReceipt
    }

export type LoomdMigrationCatalogAbortResult = LoomdMigrationCatalogState & {
  aborted: boolean
  durableAbsent?: true
}

export type LoomdMigrationCatalogReference = Pick<
  LoomdMigrationManifest,
  'migrationId' | 'manifestSha256'
>

/** An abort by reference: no receipt, since an evicted one is rebuilt only from the manifest. */
export type LoomdMigrationCatalogReferenceAbortResult = LoomdMigrationCatalogReference & {
  state: 'absent' | 'committed'
  aborted: boolean
  durableAbsent?: true
  /** The receipt was flushed before this answer; older hosts never send it. */
  durableCommitted?: true
}

export function loomdMigrationManifestHashInput(
  manifest: Omit<LoomdMigrationManifest, 'manifestSha256'>
): string {
  return serializeLoomdMigrationValue(manifest)
}

export function serializeLoomdMigrationValue(value: unknown): string {
  return JSON.stringify(canonicalizeJsonValue(value))
}

function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue)
  }
  if (!isRecord(value)) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => [key, canonicalizeJsonValue(entry)])
  )
}
