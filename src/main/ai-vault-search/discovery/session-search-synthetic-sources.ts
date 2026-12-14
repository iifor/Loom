import type { AiVaultScanIssue } from '../../../shared/ai-vault/contracts/ai-vault-types'
import { splitOpenCodeSqliteCandidate } from '../../../shared/agent-session/lifecycle/provider-handles/opencode-sqlite-session-path'
import { splitLoomJournalSessionPath } from '../../../shared/ai-vault/session-display/loom-journal-session-path'
import type {
  SessionFileCandidate,
  SessionFileDiscovery
} from '../../ai-vault/session-scanner-types'

/** A session inside a shared container rather than a standalone transcript file. */
export type SessionSearchSyntheticSource = {
  container: string
  id: string
  /** True when an empty successful sweep proves all entries are gone rather than an unknown schema. */
  allowsEmptyEnumeration?: boolean
}

export function splitSyntheticSessionSource(path: string): SessionSearchSyntheticSource | null {
  const loomJournal = splitLoomJournalSessionPath(path)
  if (loomJournal) {
    return {
      container: loomJournal.dbPath,
      id: loomJournal.loomSessionId,
      allowsEmptyEnumeration: true
    }
  }
  const devin = splitOpenCodeSqliteCandidate(path, 'devin')
  if (devin) {
    // Devin enters enumeratedContainers only after schema validation succeeds on a full sweep.
    return { container: devin.dbPath, id: devin.sessionId, allowsEmptyEnumeration: true }
  }
  const sqlite = splitOpenCodeSqliteCandidate(path, 'any')
  return sqlite ? { container: sqlite.dbPath, id: sqlite.sessionId } : null
}

/**
 * Call only with an exhaustive sweep: limited discovery cannot prove deletions.
 * Exclude failed containers; empty results require explicit enumeration evidence.
 */
export function sessionSearchEnumeratedContainers(
  candidates: readonly SessionFileCandidate[],
  issues: readonly AiVaultScanIssue[],
  discoveries: readonly SessionFileDiscovery[] = []
): Map<string, Set<string>> {
  const containers = new Map<string, Set<string>>()
  // A partial or skipped Devin/Loom-journal listing cannot prove deletion, even when it returned some rows.
  for (const { agent, loomJournal, sqliteContainer, files } of discoveries) {
    if (!sqliteContainer?.fullyEnumerated) {
      continue
    }
    if (loomJournal) {
      const ids = containers.get(sqliteContainer.path) ?? new Set<string>()
      for (const file of files) {
        const journal = splitLoomJournalSessionPath(file.path)
        if (journal?.dbPath === sqliteContainer.path) {
          ids.add(journal.loomSessionId)
        }
      }
      containers.set(sqliteContainer.path, ids)
      continue
    }
    if (agent !== 'devin') {
      continue
    }
    const ids = new Set<string>()
    for (const file of files) {
      const sqlite = splitOpenCodeSqliteCandidate(file.path, 'devin')
      if (sqlite?.dbPath === sqliteContainer.path) {
        ids.add(sqlite.sessionId)
      }
    }
    containers.set(sqliteContainer.path, ids)
  }
  for (const candidate of candidates) {
    if (
      (candidate.agent === 'devin' && splitOpenCodeSqliteCandidate(candidate.file.path, 'devin')) ||
      splitLoomJournalSessionPath(candidate.file.path)
    ) {
      continue
    }
    const synthetic = splitSyntheticSessionSource(candidate.file.path)
    if (!synthetic) {
      continue
    }
    const ids = containers.get(synthetic.container) ?? new Set<string>()
    ids.add(synthetic.id)
    containers.set(synthetic.container, ids)
  }
  for (const issue of issues) {
    if (issue.kind !== 'notice') {
      containers.delete(issue.path)
    }
  }
  return containers
}
