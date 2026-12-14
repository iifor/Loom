import { LOOMD_MIGRATION_SSH_RELAY_SOURCE_KIND } from '../../../shared/loomd-migration/loomd-migration-source-kind'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { collectLoomdMigrationSourceCatalog } from '../../persistence/migrating-loomd-catalog/source/catalog/loomd-source-catalog'
import type { Store } from '../../persistence/loading-store/store'
import { createLoomdMigrationManifest } from '../../persistence/migrating-loomd-catalog/source/catalog/loomd-migration-manifest-export'
import { IDENTITY_LOOMD_MIGRATION_PATH_REWRITER } from '../../persistence/migrating-loomd-catalog/path-rewrite/loomd-migration-path-rewrite'
import type {
  LoomdMigrationSource,
  LoomdMigrationSourceCutoverPort
} from '../../managed-server/migration/cutover/loomd-migration-source'
import { assertLoomdMigrationSourceUnchanged } from './loomd-migration-source-assertions'
import {
  fenceLoomdMigrationSource,
  releaseLoomdMigrationFence,
  resolveLoomdMigrationFence
} from './loomd-migration-source-fence'
import {
  assessLoomdMigrationTerminals,
  retireProvenExitedLeases,
  type CensusHostRelayTerminals
} from './loomd-migration-terminal-gate'
import type { SshTargetLoomdClaims } from '../targets/ssh-target-loomd-claims'
import type { LoomdMigrationPreflightStore } from '../targets/ssh-target-loomd-preflight'
import type { LoomdMigrationPaneLeasePredicate } from './loomd-migration-bridged-panes'

type SshRelayCutoverDeps = {
  userDataPath: string
  store: LoomdMigrationPreflightStore
  claims: SshTargetLoomdClaims
  /** Rebuild copied stores for every check so later edits remain visible. */
  freshSource?: () => LoomdMigrationPreflightStore
  signal?: AbortSignal
}

export function sshRelayMigrationCutoverPort(
  deps: SshRelayCutoverDeps
): LoomdMigrationSourceCutoverPort {
  return {
    verifyFence: (cutover) =>
      assertLoomdMigrationSourceUnchanged(
        { userDataPath: deps.userDataPath, store: deps.freshSource?.() ?? deps.store },
        cutover
      ),
    releaseFence: (cutover) => releaseLoomdMigrationFence(deps, cutover)
  }
}

export function createSshRelayMigrationSource(
  deps: SshRelayCutoverDeps & {
    store: LoomdMigrationPreflightStore &
      Pick<Store, 'getSshRemotePtyLeases' | 'markSshRemotePtyLease'>
    target: SshTarget
    /** Every relay endpoint on the host's account; without it exit can never be proven. */
    censusHost?: CensusHostRelayTerminals | null
    isBridgedPaneLease?: LoomdMigrationPaneLeasePredicate
  }
): LoomdMigrationSource {
  const { userDataPath, store, target } = deps
  return {
    ...sshRelayMigrationCutoverPort(deps),
    kind: LOOMD_MIGRATION_SSH_RELAY_SOURCE_KIND,
    journalKey: target.id,
    collectCatalog: () => collectLoomdMigrationSourceCatalog(store, target),
    exportManifest: (options = {}) =>
      createLoomdMigrationManifest(store, target, {
        ...options,
        rewrite: IDENTITY_LOOMD_MIGRATION_PATH_REWRITER
      }),
    assessTerminals: () => assessLoomdMigrationTerminals(store, target.id, deps.censusHost),
    retireProvenExitedTerminals: (proof) => retireProvenExitedLeases(store, target.id, proof),
    resolveFence: () => resolveLoomdMigrationFence(userDataPath, target),
    acquireFence: (args) =>
      fenceLoomdMigrationSource({
        userDataPath,
        store,
        claims: deps.claims,
        targetId: target.id,
        isBridgedPaneLease: deps.isBridgedPaneLease,
        ...args
      })
  }
}
