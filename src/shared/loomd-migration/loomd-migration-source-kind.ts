/** Legacy SSH omits source.kind to preserve signed bytes/digests. Other kinds must set kind and omit sshTargetId:
 * older destinations strip unknown fields, then fail parsing instead of importing a non-SSH source as SSH. */
import type {
  LoomdMigrationLocalWslManifestSource,
  LoomdMigrationManifestSource,
  LoomdMigrationSshManifestSource
} from './loomd-migration-manifest'
import { LOOMD_MIGRATION_LOCAL_WSL_SOURCE_RUNTIME_CAPABILITY } from '../remote-runtime/protocol/loomd-runtime-capabilities'

export const LOOMD_MIGRATION_SSH_RELAY_SOURCE_KIND = 'ssh-relay' as const

/** Non-SSH kinds and the destination capability that proves a destination parses each one. */
export const LOOMD_MIGRATION_SOURCE_KIND_CAPABILITIES = {
  'local-wsl': LOOMD_MIGRATION_LOCAL_WSL_SOURCE_RUNTIME_CAPABILITY
} as const

export type LoomdMigrationNonSshSourceKind = keyof typeof LOOMD_MIGRATION_SOURCE_KIND_CAPABILITIES
export type LoomdMigrationSourceKind =
  | typeof LOOMD_MIGRATION_SSH_RELAY_SOURCE_KIND
  | LoomdMigrationNonSshSourceKind

export const LOOMD_MIGRATION_SOURCE_KIND_UNKNOWN = 'loomd_migration_source_kind_unknown'

/** A manifest source as it travels: this build may not know every field a newer peer signed. */
export type LoomdMigrationWireSource = Readonly<Record<string, unknown>>

export function loomdMigrationManifestSourceKind(
  source: LoomdMigrationWireSource
): LoomdMigrationSourceKind {
  if (source.kind === undefined) {
    return LOOMD_MIGRATION_SSH_RELAY_SOURCE_KIND
  }
  // An explicit 'ssh-relay' is refused too: SSH has exactly one encoding, so one digest.
  if (isNonSshSourceKind(source.kind)) {
    return source.kind
  }
  throw new Error(LOOMD_MIGRATION_SOURCE_KIND_UNKNOWN)
}

function isNonSshSourceKind(kind: unknown): kind is LoomdMigrationNonSshSourceKind {
  return typeof kind === 'string' && Object.hasOwn(LOOMD_MIGRATION_SOURCE_KIND_CAPABILITIES, kind)
}

/** The capability a destination must advertise before it may see this source; null for SSH. */
export function requiredLoomdMigrationSourceCapability(
  source: LoomdMigrationWireSource
): string | null {
  const kind = loomdMigrationManifestSourceKind(source)
  return kind === LOOMD_MIGRATION_SSH_RELAY_SOURCE_KIND
    ? null
    : LOOMD_MIGRATION_SOURCE_KIND_CAPABILITIES[kind]
}

export function isLoomdMigrationLocalWslSource(
  source: LoomdMigrationManifestSource
): source is LoomdMigrationLocalWslManifestSource {
  return 'kind' in source && source.kind === 'local-wsl'
}

/** For the SSH conversion's own steps: a WSL manifest reaching them is a bug, never a fallback. */
export function requireLoomdMigrationSshSource(
  source: LoomdMigrationManifestSource
): LoomdMigrationSshManifestSource {
  if (isLoomdMigrationLocalWslSource(source)) {
    throw new Error('loomd_migration_source_not_ssh')
  }
  return source
}
