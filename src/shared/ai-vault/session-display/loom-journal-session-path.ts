const LOOM_JOURNAL_SESSION_MARKER = '#loom-journal:'

export function buildLoomJournalSessionPath(dbPath: string, loomSessionId: string): string {
  return `${dbPath}${LOOM_JOURNAL_SESSION_MARKER}${loomSessionId}`
}

export function splitLoomJournalSessionPath(
  filePath: string
): { dbPath: string; loomSessionId: string } | null {
  const index = filePath.lastIndexOf(LOOM_JOURNAL_SESSION_MARKER)
  if (index <= 0) {
    return null
  }
  const dbPath = filePath.slice(0, index)
  const loomSessionId = filePath.slice(index + LOOM_JOURNAL_SESSION_MARKER.length)
  if (
    !loomSessionId ||
    loomSessionId.includes('/') ||
    loomSessionId.includes('\\') ||
    loomSessionId.includes('#')
  ) {
    return null
  }
  return { dbPath, loomSessionId }
}

export function isLoomJournalSessionPath(filePath: string): boolean {
  return splitLoomJournalSessionPath(filePath) !== null
}
