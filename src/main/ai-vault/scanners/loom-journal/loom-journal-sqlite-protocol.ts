import type {
  AiVaultAgent,
  AiVaultScanIssue,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { extractString } from '../../../../shared/text/trimmed-string'
import { splitWorktreeIdForFilesystem } from '../../../../shared/worktree/id'
import type { TranscriptMessage } from '../../transcripts/session-transcript-consumers'

export type LoomJournalDiscoveryRow = {
  sessionId: string
  nativeId: string | null
  agent: AiVaultAgent
  cwd: string | null
  mtimeMs: number
  lastSequence: number
}

export type LoomJournalDiscoverValue = {
  rows: LoomJournalDiscoveryRow[]
  issues: AiVaultScanIssue[]
}

export type LoomJournalCaptureValue = {
  session: AiVaultSession | null
  messages: TranscriptMessage[]
}

export type LoomJournalDiscoverRequest = {
  id: number
  kind: 'loomJournalDiscover'
  dbPath: string
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type LoomJournalParseRequest = {
  id: number
  kind: 'loomJournalParse'
  dbPath: string
  loomSessionId: string
  platform: NodeJS.Platform
  fullFirstUserPrompt?: boolean
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type LoomJournalCaptureRequest = {
  id: number
  kind: 'loomJournalCapture'
  dbPath: string
  loomSessionId: string
  platform: NodeJS.Platform
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type LoomJournalSqliteRequest =
  | LoomJournalDiscoverRequest
  | LoomJournalParseRequest
  | LoomJournalCaptureRequest

export type LoomJournalSqliteResponse =
  | {
      id: number
      ok: true
      kind: 'loomJournalDiscover'
      value: LoomJournalDiscoverValue
      maxSnapshotMs?: number
    }
  | {
      id: number
      ok: true
      kind: 'loomJournalParse'
      value: AiVaultSession | null
      maxSnapshotMs?: number
    }
  | {
      id: number
      ok: true
      kind: 'loomJournalCapture'
      value: LoomJournalCaptureValue
      maxSnapshotMs?: number
    }
  | { id: number; ok: false; error: string; maxSnapshotMs?: number }

export function isLoomJournalSqliteRequest(request: {
  kind: string
}): request is LoomJournalSqliteRequest {
  return (
    request.kind === 'loomJournalDiscover' ||
    request.kind === 'loomJournalParse' ||
    request.kind === 'loomJournalCapture'
  )
}

export function resolveLoomJournalRecordCwd(
  launchDirectory: string | null,
  workspaceId: string | null,
  workspaceKind: string | null,
  folderWorkspacePathsById?: Readonly<Record<string, string>>
): string | null {
  if (launchDirectory) {
    return launchDirectory
  }
  if (!workspaceId) {
    return null
  }
  if (workspaceKind === 'folder') {
    return extractString(folderWorkspacePathsById?.[workspaceId])
  }
  return splitWorktreeIdForFilesystem(workspaceId)?.worktreePath ?? null
}
