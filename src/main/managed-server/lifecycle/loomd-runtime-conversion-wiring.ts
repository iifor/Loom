import { encodePairingOffer } from '../../../shared/remote-runtime/pairing/pairing'
import {
  getPreferredPairingOffer,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { disconnectRegisteredSshTarget } from '../../ipc/ssh/ssh-session-teardown'
import type { LoomdMigrationDestinationCatalog } from '../migration/cutover/loomd-migration-cutover-coordinator'
import {
  abortRemoteLoomdMigrationCatalog,
  commitRemoteLoomdMigrationCatalog,
  readRemoteLoomdMigrationCatalogState,
  stageRemoteLoomdMigrationCatalog
} from '../migration/catalog/loomd-migration-catalog-client'
import {
  listRemoteLoomdRepositories,
  type LoomdServerRepository
} from '../migration/linking/loomd-server-repositories'
import {
  stageRemoteLoomdMigrationBlobChunk,
  stageRemoteLoomdMigrationSnapshotChunk
} from '../migration/transfers/loomd-migration-chunk-client'
import { readRemoteLoomdMigrationCapabilities } from '../migration/catalog/loomd-migration-capabilities-client'
import { abortRemoteLoomdMigrationCatalogByReference } from '../migration/catalog/loomd-migration-catalog-reference-client'
import {
  enableRemoteLoomdAutomation,
  type EnableServerAutomation
} from '../../persistence/migrating-loomd-catalog/retained-source/loomd-migration-moved-automations'
import { censusHostRelayTerminalsFor } from '../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import { isBridgeableLease } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-leases'
import type { LoomdManagedConversionArgs } from './loomd-runtime-conversion'

import {
  listRemoteLoomdFolderCatalog,
  type LoomdServerFolderCatalog
} from '../migration/linking/loomd-server-folder-workspaces'

export function loomdMigrationDestinationFor(
  environment: KnownRuntimeEnvironment
): LoomdMigrationDestinationCatalog {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  const options = environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  return {
    readState: (manifest) => readRemoteLoomdMigrationCatalogState(pairingCode, manifest, options),
    stage: (manifest) => stageRemoteLoomdMigrationCatalog(pairingCode, manifest, options),
    commit: (manifest) => commitRemoteLoomdMigrationCatalog(pairingCode, manifest, options),
    abort: (manifest) => abortRemoteLoomdMigrationCatalog(pairingCode, manifest, options),
    abortByReference: (manifest) =>
      abortRemoteLoomdMigrationCatalogByReference(pairingCode, manifest, options),
    stageChunk: (request) => stageRemoteLoomdMigrationSnapshotChunk(pairingCode, request, options),
    readCapabilities: () => readRemoteLoomdMigrationCapabilities(pairingCode, options),
    stageBlobChunk: (request) => stageRemoteLoomdMigrationBlobChunk(pairingCode, request, options)
  }
}

export function loomdServerRepositoriesFor(
  environment: KnownRuntimeEnvironment
): Promise<LoomdServerRepository[]> {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  return listRemoteLoomdRepositories(
    pairingCode,
    environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  )
}

export function loomdServerFolderCatalogFor(
  environment: KnownRuntimeEnvironment
): Promise<LoomdServerFolderCatalog> {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  return listRemoteLoomdFolderCatalog(
    pairingCode,
    environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  )
}

export function loomdServerAutomationEnablerFor(
  environment: KnownRuntimeEnvironment
): EnableServerAutomation {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  const options = environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  return (automation) => enableRemoteLoomdAutomation(pairingCode, automation, options)
}

export function conversionCollaborators(): Pick<
  LoomdManagedConversionArgs,
  | 'destinationFor'
  | 'serverRepositoriesFor'
  | 'serverFolderCatalogFor'
  | 'serverAutomationEnablerFor'
  | 'censusHost'
  | 'isBridgedPaneLease'
  | 'releaseDirectSession'
> {
  return {
    destinationFor: loomdMigrationDestinationFor,
    serverRepositoriesFor: loomdServerRepositoriesFor,
    serverFolderCatalogFor: loomdServerFolderCatalogFor,
    serverAutomationEnablerFor: loomdServerAutomationEnablerFor,
    censusHost: (target) => censusHostRelayTerminalsFor(target)(),
    isBridgedPaneLease: isBridgeableLease,
    releaseDirectSession: disconnectRegisteredSshTarget
  }
}
