import { createHash, randomUUID } from 'node:crypto'

import {
  LOOMD_MIGRATION_MANIFEST_VERSION,
  parseLoomdMigrationManifest
} from '../../../../../shared/loomd-migration/loomd-migration-manifest-validation'

import type {
  LoomdMigrationCatalogPayload,
  LoomdMigrationManifest
} from '../../../../../shared/loomd-migration/loomd-migration-manifest'

import {
  LOOMD_MIGRATION_BLOB_KIND_CONTRACTS,
  type LoomdMigrationBlobDescriptor
} from '../../../../../shared/loomd-migration/loomd-migration-blob-transfer'

import {
  loomdMigrationAutomationRunHistoryBlob,
  serializeLoomdMigrationAutomationRunHistory,
  withLoomdMigrationAutomationRunHistory
} from '../../../../../shared/loomd-migration/loomd-migration-automation-run-history'

import type { SshTarget } from '../../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../loading-store/store'
import { collectLoomdMigrationSourceCatalog } from './loomd-source-catalog'
import { computeLoomdMigrationManifestSha256 } from '../../../../loomd/migration/loomd-migration-manifest-digest'
import {
  IDENTITY_LOOMD_MIGRATION_PATH_REWRITER,
  rewriteLoomdMigrationPayloadPaths,
  type LoomdMigrationPathRewriter
} from '../../path-rewrite/loomd-migration-path-rewrite'

import {
  LOOMD_MIGRATION_MANIFEST_TOO_LARGE,
  describeOversizedLoomdMigrationPayload,
  formatKib
} from '../../../../managed-server/migration/catalog/loomd-migration-payload-capacity'

import { hasDormantState } from '../dormancy/loomd-migration-dormant-state'

export type LoomdMigrationExportStore = Pick<
  Store,
  | 'collectLoomdMigrationSourceDormantState'
  | 'getFolderWorkspaces'
  | 'getProjectGroups'
  | 'getRepos'
> & {
  /** Groups the server's record wins for: still read for row ownership, never exported. */
  serverOwnedProjectGroupIds?: ReadonlySet<string>
}

export type LoomdMigrationManifestExportOptions = {
  migrationId?: string
  now?: () => Date
  destinationEnvironmentId?: string
  onlyCatalog?: LoomdMigrationCatalogIds
  /** Maps source paths to destination paths before signing; identity for an SSH host. */
  rewrite?: LoomdMigrationPathRewriter
  /** Re-export a journal written before run history moved out of the manifest, as it was signed. */
  inlineAutomationRuns?: boolean
}

export type LoomdMigrationExportedBlob = {
  descriptor: LoomdMigrationBlobDescriptor
  bytes: Buffer
}

export type LoomdMigrationManifestExport = {
  manifest: LoomdMigrationManifest
  /** The bytes of every blob the manifest names. */
  blobs: LoomdMigrationExportedBlob[]
}

export function createLoomdMigrationManifest(
  store: LoomdMigrationExportStore,
  target: SshTarget,
  options: LoomdMigrationManifestExportOptions = {}
): LoomdMigrationManifest {
  return exportLoomdMigrationManifest(store, target, options).manifest
}

export function exportLoomdMigrationManifest(
  store: LoomdMigrationExportStore,
  target: SshTarget,
  options: LoomdMigrationManifestExportOptions = {}
): LoomdMigrationManifestExport {
  const rewrite = options.rewrite ?? IDENTITY_LOOMD_MIGRATION_PATH_REWRITER
  const collected = restrictCatalog(
    collectLoomdMigrationSourceCatalog(store, target),
    options.onlyCatalog
  )
  const serverOwned = store.serverOwnedProjectGroupIds
  const sourcePayload = serverOwned
    ? {
        ...collected,
        projectGroups: collected.projectGroups.filter((group) => !serverOwned.has(group.id))
      }
    : collected
  const source = {
    sshTargetId: target.id,
    sshTargetGeneration: target.generation ?? null,
    targetLabel: target.label
  }
  const dormantState = store.collectLoomdMigrationSourceDormantState(
    source,
    sourcePayload,
    options.destinationEnvironmentId
  )
  // Select dormant state using source identities before rewriting destination paths.
  const rewritten = rewriteLoomdMigrationPayloadPaths(
    { ...sourcePayload, ...(hasDormantState(dormantState) ? { dormantState } : {}) },
    rewrite
  )
  const { payload, runHistory } = options.inlineAutomationRuns
    ? { payload: rewritten, runHistory: null }
    : moveAutomationRunsToBlob(rewritten)
  const unsigned = {
    version: LOOMD_MIGRATION_MANIFEST_VERSION,
    migrationId: options.migrationId ?? randomUUID(),
    createdAt: (options.now ?? (() => new Date()))().toISOString(),
    source,
    payload,
    ...(options.destinationEnvironmentId
      ? { destinationEnvironmentId: options.destinationEnvironmentId }
      : {})
  }
  try {
    // Sign what the journal and the host read back: the parsed form (the parser keeps only the fields
    // it knows) of the JSON (a value with toJSON serializes differently), never the live objects.
    const { manifestSha256: _unsigned, ...normalized } = parseLoomdMigrationManifest({
      ...JSON.parse(JSON.stringify(unsigned)),
      manifestSha256: UNSIGNED_DIGEST
    })
    if (runHistory) {
      // Refuse here what the destination's commit would refuse, while nothing is fenced.
      withLoomdMigrationAutomationRunHistory(normalized, runHistory.bytes.toString('utf8'))
    }
    return {
      manifest: { ...normalized, manifestSha256: computeLoomdMigrationManifestSha256(normalized) },
      blobs: runHistory ? [runHistory] : []
    }
  } catch (error) {
    if (error instanceof Error && error.message === LOOMD_MIGRATION_MANIFEST_TOO_LARGE) {
      throw new Error(describeOversizedLoomdMigrationPayload(payload))
    }
    throw error
  }
}

/** Run history scales with every run ever kept, so it travels beside the manifest, never in it. */
function moveAutomationRunsToBlob(payload: LoomdMigrationCatalogPayload): {
  payload: LoomdMigrationCatalogPayload
  runHistory: LoomdMigrationExportedBlob | null
} {
  if (!payload.dormantState?.automationRuns?.length) {
    return { payload, runHistory: null }
  }
  const { automationRuns, ...dormantState } = payload.dormantState
  // The JSON round trip matches what the manifest's own normalization keeps.
  const bytes = Buffer.from(
    serializeLoomdMigrationAutomationRunHistory(JSON.parse(JSON.stringify(automationRuns))),
    'utf8'
  )
  const maxBytes = LOOMD_MIGRATION_BLOB_KIND_CONTRACTS['automation-run-history'].maxBytes
  if (bytes.length > maxBytes) {
    throw new Error(
      `This SSH host's automation run history is too large to move to its Loom server ` +
        `(${formatKib(bytes.length)}, limit ${formatKib(maxBytes)}). Delete automations you no ` +
        `longer need from this host's projects; their run history goes with them. Then reconnect. ` +
        `(loomd_migration_automation_run_history_too_large)`
    )
  }
  const ref = { sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }
  return {
    payload: {
      ...payload,
      dormantState: { ...dormantState, automationRunHistory: ref }
    },
    runHistory: { descriptor: loomdMigrationAutomationRunHistoryBlob(ref), bytes }
  }
}

const UNSIGNED_DIGEST = '0'.repeat(64)

export type LoomdMigrationCatalogIds = {
  repositoryIds: ReadonlySet<string>
  folderWorkspaceIds: ReadonlySet<string>
  projectGroupIds: ReadonlySet<string>
}

export function loomdMigrationCatalogIds(
  payloads: readonly LoomdMigrationCatalogPayload[]
): LoomdMigrationCatalogIds {
  return {
    repositoryIds: new Set(payloads.flatMap((p) => p.repositories.map((row) => row.id))),
    folderWorkspaceIds: new Set(payloads.flatMap((p) => p.folderWorkspaces.map((row) => row.id))),
    projectGroupIds: new Set(payloads.flatMap((p) => p.projectGroups.map((row) => row.id)))
  }
}

function restrictCatalog(
  payload: LoomdMigrationCatalogPayload,
  ids: LoomdMigrationCatalogIds | undefined
): LoomdMigrationCatalogPayload {
  if (!ids) {
    return payload
  }
  return {
    repositories: payload.repositories.filter((row) => ids.repositoryIds.has(row.id)),
    folderWorkspaces: payload.folderWorkspaces.filter((row) => ids.folderWorkspaceIds.has(row.id)),
    projectGroups: payload.projectGroups.filter((row) => ids.projectGroupIds.has(row.id))
  }
}
