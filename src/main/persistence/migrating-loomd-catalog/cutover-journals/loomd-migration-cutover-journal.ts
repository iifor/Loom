/** Persist journals in owner-only profile sidecars: older profile schemas drop unknown fields but retain fences, so an in-profile journal could vanish on downgrade. Unreadable journals fail closed. */
import {
  MAX_LOOMD_MIGRATION_SOURCE_CUTOVERS,
  isRetainedLoomdMigrationSourceCutover,
  parseLoomdMigrationSourceCutover,
  type LoomdMigrationSourceCutover
} from '../../../../shared/loomd-migration/loomd-migration-source-cutover'
import {
  createMigrationJournalDirectory,
  orderMigrationJournalChain
} from './migration-journal-directory'

class LoomdMigrationCutoverJournalUnreadableError extends Error {
  constructor(detail: string) {
    super(`The migration journal cannot be read, so the SSH host stays fenced: ${detail}`)
    this.name = 'LoomdMigrationCutoverJournalUnreadableError'
  }
}

type JournalChangeListener = (userDataPath: string) => void
let journalChangeListener: JournalChangeListener | null = null

export function setLoomdMigrationJournalChangeListener(
  listener: JournalChangeListener | null
): void {
  journalChangeListener = listener
}

const journals = createMigrationJournalDirectory({
  directoryName: 'loomd-migration-cutovers',
  // A manifest carries catalog rows and dormant session state, never scrollback bytes.
  maxFileBytes: 16 * 1024 * 1024,
  parse: parseLoomdMigrationSourceCutover,
  unreadable: (detail) => new LoomdMigrationCutoverJournalUnreadableError(detail),
  onChange: (userDataPath) => journalChangeListener?.(userDataPath)
})

export function loomdMigrationCutoverJournalDirectory(userDataPath: string): string {
  return journals.directory(userDataPath)
}

/** Never skip an unreadable or untrusted journal. */
export function listLoomdMigrationSourceCutovers(
  userDataPath: string
): LoomdMigrationSourceCutover[] {
  return journals.list(userDataPath)
}

export function findLoomdMigrationSourceCutoverForTarget(
  userDataPath: string,
  sshTargetId: string
): LoomdMigrationSourceCutover | null {
  const chain = listLoomdMigrationCutoverChainForTarget(userDataPath, sshTargetId)
  return chain.at(-1) ?? null
}

/** Oldest first; throws unless the target's journals form one chain of delta moves. */
export function listLoomdMigrationCutoverChainForTarget(
  userDataPath: string,
  sshTargetId: string
): LoomdMigrationSourceCutover[] {
  const matches = listLoomdMigrationSourceCutovers(userDataPath).filter(
    (cutover) => cutover.sshTargetId === sshTargetId
  )
  return orderMigrationJournalChain(
    matches,
    (detail) => new LoomdMigrationCutoverJournalUnreadableError(detail),
    `SSH target ${sshTargetId}`
  )
}

/** Flush before returning so later fence writes always have a durable journal. */
export function writeLoomdMigrationSourceCutover(
  userDataPath: string,
  cutover: LoomdMigrationSourceCutover
): void {
  const parsed = parseLoomdMigrationSourceCutover(cutover)
  const existing = listLoomdMigrationSourceCutovers(userDataPath)
  // Finished retained cutovers can wait two releases; only in-flight journals count toward the bound.
  const inFlight = existing.filter(
    (entry) => entry.phase !== 'source-retired' && !isRetainedLoomdMigrationSourceCutover(entry)
  )
  if (
    !existing.some((entry) => entry.migrationId === parsed.migrationId) &&
    inFlight.length >= MAX_LOOMD_MIGRATION_SOURCE_CUTOVERS
  ) {
    throw new Error('loomd_migration_cutover_capacity_exceeded')
  }
  journals.write(userDataPath, parsed)
}

export function removeLoomdMigrationSourceCutover(userDataPath: string, migrationId: string): void {
  journals.remove(userDataPath, migrationId)
}

export function removeLoomdMigrationJournalsForDestination(
  userDataPath: string,
  sshTargetId: string,
  environmentId: string
): void {
  for (const cutover of listLoomdMigrationSourceCutovers(userDataPath)) {
    if (cutover.sshTargetId === sshTargetId && cutover.destinationEnvironmentId === environmentId) {
      removeLoomdMigrationSourceCutover(userDataPath, cutover.migrationId)
    }
  }
}
