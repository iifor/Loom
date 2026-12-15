import type { UsageStoreHost, UsageWorktreeCatalog } from './usage-store-host'

export function createTestUsageStoreHost(options: {
  userDataPath: string
  catalog?: UsageWorktreeCatalog
  profileDirs?: string[]
  signal?: AbortSignal
}): UsageStoreHost {
  return {
    userDataPath: options.userDataPath,
    signal: options.signal ?? new AbortController().signal,
    readCatalog: async () => options.catalog ?? { repoIds: [], worktreesByRepo: [] },
    claudeProfileDirs: async () => options.profileDirs ?? [],
    openCodeAccountDataDirs: async () => []
  }
}
