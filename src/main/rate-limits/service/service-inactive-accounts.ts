import { RateLimitServicePolling } from './service-polling'
export abstract class RateLimitServiceInactiveAccounts extends RateLimitServicePolling {
  // Older desktop and paired clients still request background reads for saved logins.
  async fetchInactiveClaudeAccountsOnOpen(_preview = false, _force = false): Promise<void> {}
  async fetchInactiveCodexAccountsOnOpen(_force = false): Promise<void> {}
  async fetchInactiveAntigravityAccountsOnOpen(_force = false): Promise<void> {}

  evictInactiveClaudeCache(accountId: string): void {
    this.inactiveClaudeCache.delete(accountId)
    this.inactiveClaudeFetching.delete(accountId)
    this.pushToRenderer()
  }

  protected pruneInactiveClaudeState(): void {
    this.pruneInactiveMap(
      this.inactiveClaudeAccountsResolver?.(),
      this.inactiveClaudeCache,
      this.inactiveClaudeFetching
    )
  }

  protected pruneInactiveCodexState(): void {
    this.pruneInactiveMap(
      this.inactiveCodexAccountsResolver?.(),
      this.inactiveCodexCache,
      this.inactiveCodexFetching
    )
  }

  evictInactiveCodexCache(accountId: string): void {
    // Clear one account without invalidating sibling fetches/results.
    this.inactiveCodexCache.delete(accountId)
    this.inactiveCodexFetching.delete(accountId)
    this.pushToRenderer()
  }
}
