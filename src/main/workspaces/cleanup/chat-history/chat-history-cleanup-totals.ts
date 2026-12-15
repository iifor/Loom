import type { EventProps } from '../../../../shared/telemetry/telemetry-event-classification'

type CleanupRunProps = EventProps<'chat_history_cleanup_run'>

export type ChatHistoryCleanupOutcome = CleanupRunProps['outcome']
export type ChatHistoryCleanupKeptReason = CleanupRunProps['top_kept_reason']
export type ChatHistoryCleanupAgentTotals = {
  deleted: number
  bytes: number
  kept: number
  failed: number
}
export type ChatHistoryCleanupTelemetry = {
  outcome: Exclude<ChatHistoryCleanupOutcome, 'timed_out' | 'failed'>
  nestedParents: number
  outOfScope: number
  agents: {
    loomChats: ChatHistoryCleanupAgentTotals
    claude: ChatHistoryCleanupAgentTotals
    codex: ChatHistoryCleanupAgentTotals
    otherAgents: ChatHistoryCleanupAgentTotals
  }
  topKeptReason: ChatHistoryCleanupKeptReason
}
