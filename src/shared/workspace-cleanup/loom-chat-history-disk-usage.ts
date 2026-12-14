const GB = 1024 ** 3

/** Suggest turning on deleted-workspace chat cleanup once the journal reaches 5 GB. */
export const LOOM_CHAT_HISTORY_NOTICE_BYTES = 5 * GB

/** Disk space Loom's own chat history database takes on one host. */
export type LoomChatHistoryDiskUsage = {
  bytes: number
}
