/** Expose fenced-source checks/release through the cutover port; conversion owns terminal assessment, export and fence acquisition. */
import type { LoomdMigrationSourceKind } from '../../../../shared/loomd-migration/loomd-migration-source-kind'
import type {
  LoomdMigrationCatalogPayload,
  LoomdMigrationManifest
} from '../../../../shared/loomd-migration/loomd-migration-manifest'
import type { LoomdMigrationSourceCutover } from '../../../../shared/loomd-migration/loomd-migration-source-cutover'
import type {
  LoomdMigrationExportedBlob,
  LoomdMigrationManifestExportOptions
} from '../../../persistence/migrating-loomd-catalog/source/catalog/loomd-migration-manifest-export'
import type {
  LoomdMigrationFenceResult,
  LoomdMigrationFenceState
} from '../../../ssh/migration-source/loomd-migration-source-fence'
import type { LoomdMigrationTerminalVerdict } from '../../../ssh/migration-source/loomd-migration-terminal-gate'

export type LoomdMigrationSourceCutoverPort = {
  /** Before every stage and commit; throws unless the fenced source still matches the journal.
   * Returns the bytes of the blobs its manifest names, which that match proves are the journaled ones. */
  verifyFence: (cutover: LoomdMigrationSourceCutover) => LoomdMigrationExportedBlob[]
  /** Drops the fence, then the journal; only on proof the destination holds nothing. */
  releaseFence: (cutover: LoomdMigrationSourceCutover) => Promise<void>
}

type LoomdMigrationFenceAcquireArgs = {
  destinationEnvironmentId: string
  destinationName: string
  terminalProof: LoomdMigrationTerminalVerdict
  now?: () => Date
  signal?: AbortSignal
}

export type LoomdMigrationSource = LoomdMigrationSourceCutoverPort & {
  readonly kind: LoomdMigrationSourceKind
  readonly journalKey: string
  collectCatalog: () => LoomdMigrationCatalogPayload
  /** Rewrite paths before signing; export must not mutate source. */
  exportManifest: (options?: LoomdMigrationManifestExportOptions) => LoomdMigrationManifest
  /** Before the fence. Loss of contact is `unverifiable`, never `exited`. */
  assessTerminals: () => Promise<LoomdMigrationTerminalVerdict>
  retireProvenExitedTerminals: (proof: LoomdMigrationTerminalVerdict) => void
  /** Throws when the journal cannot be read: an unreadable record keeps the source fenced. */
  resolveFence: () => LoomdMigrationFenceState
  /** Journal, then fence, then flush, then the terminal re-check under the fence. */
  acquireFence: (args: LoomdMigrationFenceAcquireArgs) => Promise<LoomdMigrationFenceResult>
}
