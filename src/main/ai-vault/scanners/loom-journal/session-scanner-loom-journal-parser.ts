import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { shouldCaptureFullFirstUserPrompt } from '../../prompts/session-scanner-first-user-prompt'
import {
  throwIfAiVaultScanCancelled,
  waitForAiVaultScan
} from '../../scan-lifecycle/ai-vault-scan-cancellation'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'
import {
  captureLoomJournalSessionViaWorker,
  parseLoomJournalSessionViaWorker
} from './session-scanner-loom-journal-worker'

export async function parseLoomJournalSession(args: {
  dbPath: string
  loomSessionId: string
  platform: NodeJS.Platform
  messages?: TranscriptMessageSink
  signal?: AbortSignal
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}): Promise<AiVaultSession | null> {
  throwIfAiVaultScanCancelled(args.signal)
  if (!args.messages?.active) {
    return parseLoomJournalSessionViaWorker({
      dbPath: args.dbPath,
      loomSessionId: args.loomSessionId,
      platform: args.platform,
      fullFirstUserPrompt: shouldCaptureFullFirstUserPrompt(),
      folderWorkspacePathsById: args.folderWorkspacePathsById,
      signal: args.signal
    })
  }
  const { session, messages } = await captureLoomJournalSessionViaWorker({
    dbPath: args.dbPath,
    loomSessionId: args.loomSessionId,
    platform: args.platform,
    folderWorkspacePathsById: args.folderWorkspacePathsById,
    signal: args.signal
  })
  for (const message of messages) {
    throwIfAiVaultScanCancelled(args.signal)
    args.messages.push(message)
    await waitForAiVaultScan(args.messages.drain?.() ?? Promise.resolve(), args.signal)
  }
  throwIfAiVaultScanCancelled(args.signal)
  return session
}
