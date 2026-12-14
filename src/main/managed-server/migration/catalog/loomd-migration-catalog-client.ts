import { hasModernAutomationLaunchSetup } from '../../../../shared/automations/launch/automation-launch-setup'
import { automationCanonicalLaunchSetup } from '../../../../shared/automations/launch/automation-canonical-launch-setup'
import { AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY } from '../../../../shared/automations/automation-runtime-capabilities'
import {
  parseLoomdMigrationCatalogAbortResult,
  parseLoomdMigrationCatalogState
} from '../../../../shared/loomd-migration/loomd-migration-catalog-state'

import type {
  LoomdMigrationCatalogAbortResult,
  LoomdMigrationCatalogState,
  LoomdMigrationManifest
} from '../../../../shared/loomd-migration/loomd-migration-manifest'

import {
  findUnsupportedMigrationBlobKind,
  loomdMigrationBlobKindUnsupportedBlocker
} from '../../../../shared/loomd-migration/loomd-migration-blob-transfer'

import type { LoomdMigrationBlobDescriptor } from '../../../../shared/loomd-migration/loomd-migration-blob-transfer'
import { loomdMigrationManifestBlobs } from '../../../../shared/loomd-migration/loomd-migration-automation-run-history'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import { assertLoomdMigrationRequestFits } from './loomd-migration-request-budget'
import { hasExtraAgentArgs } from '../../../../shared/agent-launch/startup/automation-extra-agent-args'
import { requiredLoomdMigrationSourceCapability } from '../../../../shared/loomd-migration/loomd-migration-source-kind'
import type { CatalogRequestOptions } from './loomd-migration-request'
import { sendSupportedMigrationRequest } from './loomd-migration-request'

type LoomdCatalogMigrationOperation = 'abort' | 'commit' | 'stage' | 'state'

const METHOD_BY_OPERATION: Record<LoomdCatalogMigrationOperation, string> = {
  abort: 'loomd.migration.abortCatalog',
  commit: 'loomd.migration.commitCatalog',
  stage: 'loomd.migration.stageCatalog',
  state: 'loomd.migration.catalogState'
}

export function stageRemoteLoomdMigrationCatalog(
  pairingCode: string,
  manifest: LoomdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<LoomdMigrationCatalogState> {
  return requestCatalogState(pairingCode, 'stage', manifest, options)
}

/** Expected blobs make the destination refuse incomplete commits. */
export async function commitRemoteLoomdMigrationCatalog(
  pairingCode: string,
  manifest: LoomdMigrationManifest,
  options: CatalogRequestOptions & {
    expectedBlobs?: readonly LoomdMigrationBlobDescriptor[]
  } = {}
): Promise<LoomdMigrationCatalogState> {
  const result = await request(pairingCode, 'commit', manifest, options, options.expectedBlobs)
  return parseLoomdMigrationCatalogState(result, manifest)
}

export function readRemoteLoomdMigrationCatalogState(
  pairingCode: string,
  manifest: LoomdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<LoomdMigrationCatalogState> {
  return requestCatalogState(pairingCode, 'state', manifest, options)
}

export async function abortRemoteLoomdMigrationCatalog(
  pairingCode: string,
  manifest: LoomdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<LoomdMigrationCatalogAbortResult> {
  const result = await request(pairingCode, 'abort', manifest, options)
  const parsed = parseLoomdMigrationCatalogAbortResult(result, manifest)
  // Older already-absent replies prove no durability, unlike real aborts.
  if (parsed.state === 'absent' && !parsed.aborted && parsed.durableAbsent !== true) {
    throw new Error('loomd_migration_abort_durability_unverifiable:destination_update_required')
  }
  return parsed
}

async function requestCatalogState(
  pairingCode: string,
  operation: Exclude<LoomdCatalogMigrationOperation, 'abort'>,
  manifest: LoomdMigrationManifest,
  options: CatalogRequestOptions
): Promise<LoomdMigrationCatalogState> {
  const result = await request(pairingCode, operation, manifest, options)
  return parseLoomdMigrationCatalogState(result, manifest)
}

async function request(
  pairingCode: string,
  operation: LoomdCatalogMigrationOperation,
  manifest: LoomdMigrationManifest,
  options: CatalogRequestOptions,
  expectedBlobs: readonly LoomdMigrationBlobDescriptor[] = []
): Promise<unknown> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('loomd_migration_pairing_code_invalid')
  }
  // Preserve exact { manifest } wire shape for blob-free and SSH moves.
  const params = expectedBlobs.length > 0 ? { manifest, expectedBlobs } : { manifest }
  // Validation-size limits can exceed sealed-frame capacity; reject before the host closes the socket.
  assertLoomdMigrationRequestFits(params)
  const imports = operation === 'stage' || operation === 'commit'
  const carriesExtraAgentArgs =
    imports &&
    (manifest.payload.dormantState?.automations ?? []).some((automation) =>
      hasExtraAgentArgs(automation.extraAgentArgs)
    )
  // An older host would drop the blob a manifest names and import without its rows.
  const requiredBlobs = imports
    ? [...expectedBlobs, ...loomdMigrationManifestBlobs(manifest)]
    : expectedBlobs
  const response = await sendSupportedMigrationRequest(
    pairing,
    METHOD_BY_OPERATION[operation],
    params,
    options,
    carriesExtraAgentArgs,
    // Recheck source capabilities on every operation; older hosts may misparse non-SSH sources.
    requiredLoomdMigrationSourceCapability(manifest.source),
    // Hosts without blob capability would strip expectedBlobs and commit unchecked.
    (capabilities) => {
      if (
        imports &&
        (manifest.payload.dormantState?.automations ?? []).some((automation) =>
          hasModernAutomationLaunchSetup(automationCanonicalLaunchSetup(automation))
        ) &&
        !capabilities.includes(AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY)
      ) {
        throw new Error(
          'Update Loom on the destination host to keep automation agent launch settings.'
        )
      }
      const unsupported = findUnsupportedMigrationBlobKind(requiredBlobs, capabilities)
      if (unsupported) {
        throw new Error(loomdMigrationBlobKindUnsupportedBlocker(unsupported))
      }
    }
  )
  if (!response.ok) {
    throw new Error(`loomd_migration_${operation}_failed:${response.error.message}`)
  }
  return response.result
}
