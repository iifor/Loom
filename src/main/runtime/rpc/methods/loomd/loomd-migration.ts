import type { z } from 'zod'
import {
  LoomdMigrationCatalogParams,
  LoomdMigrationCatalogReferenceParams,
  LoomdMigrationCommitCatalogParams
} from '../../../../../shared/rpc-contract/host-management/loomd-migration-params'
import { parseLoomdMigrationManifest } from '../../../../../shared/loomd-migration/loomd-migration-manifest-validation'
import { LoomdMigrationSnapshotChunkRequestSchema } from '../../../../../shared/loomd-migration/loomd-migration-scrollback'
import { LoomdMigrationBlobChunkRequestSchema } from '../../../../../shared/loomd-migration/loomd-migration-blob-transfer'
import { assertLoomdMigrationManifestDigest } from '../../../../loomd/migration/loomd-migration-manifest-digest'
import { assertLoomdMigrationSourceServedHere } from '../../../../loomd/migration/loomd-migration-wsl-destination'
import { defineMethod, type RpcContext } from '../../core'

export const LOOMD_MIGRATION_METHODS = [
  defineMethod({
    name: 'loomd.migration.stageCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: LoomdMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageLoomdMigrationCatalog(migrationManifest(params), {
        signal: context.signal
      })
    }
  }),
  defineMethod({
    name: 'loomd.migration.commitCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: LoomdMigrationCommitCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.commitStagedLoomdMigrationCatalog(migrationManifest(params), {
        signal: context.signal,
        ...(params.expectedBlobs ? { expectedBlobs: params.expectedBlobs } : {})
      })
    }
  }),
  defineMethod({
    name: 'loomd.migration.stageSnapshotChunk',
    permission: 'host-admin',
    share: 'not-shared',
    params: LoomdMigrationSnapshotChunkRequestSchema,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageLoomdMigrationSnapshotChunk(params)
    }
  }),
  // A separate method, not a field on stageSnapshotChunk: an older host would strip the field and
  // stage the bytes as a snapshot.
  defineMethod({
    name: 'loomd.migration.stageBlobChunk',
    permission: 'host-admin',
    share: 'not-shared',
    params: LoomdMigrationBlobChunkRequestSchema,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageLoomdMigrationBlobChunk(params)
    }
  }),
  defineMethod({
    name: 'loomd.migration.abortCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: LoomdMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.abortStagedLoomdMigrationCatalog(migrationManifest(params), {
        signal: context.signal
      })
    }
  }),
  // Why a reference: a source fenced on a manifest no request can carry must still be releasable.
  defineMethod({
    name: 'loomd.migration.abortCatalogByReference',
    permission: 'host-admin',
    share: 'not-shared',
    params: LoomdMigrationCatalogReferenceParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.abortStagedLoomdMigrationCatalogByReference(params, {
        signal: context.signal
      })
    }
  }),
  defineMethod({
    name: 'loomd.migration.catalogState',
    permission: 'host-admin',
    share: 'not-shared',
    params: LoomdMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.getLoomdMigrationCatalogState(migrationManifest(params))
    }
  })
]

function migrationManifest(params: z.infer<typeof LoomdMigrationCatalogParams>) {
  const manifest = parseLoomdMigrationManifest(params.manifest)
  // Raw, not parsed: parsing drops fields this host predates, which a newer client signed.
  assertLoomdMigrationManifestDigest(params.manifest)
  assertLoomdMigrationSourceServedHere(manifest.source)
  return manifest
}

function requireMigrationRuntimeClient(context: RpcContext): void {
  if (context.clientKind !== 'runtime' || !context.pairedDeviceId) {
    throw new Error('loomd_migration_runtime_client_required')
  }
}
