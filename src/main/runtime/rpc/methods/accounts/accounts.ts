import { defineMethod, notShared } from '../../core'
import { ACCOUNT_SUBSCRIPTION_METHOD } from './account-subscription-method'
import type { OrcadFeature } from '../../startup/orcad-readiness'
import type { RateLimitService } from '../../../../rate-limits/service/rate-limit-service'
import {
  AccountsUnsubscribeParams,
  type ExplicitUsageRefreshProvider,
  ListAccountsParams
} from '../../../../../shared/rpc-contract/accounts/accounts-params'
import { HostAccountLaunchEnvParams } from '../../../../../shared/agent-launch/startup/host-account-launch-env'
import { withTimeout } from '../../../../../shared/concurrency/promise-timeout-fallback'

// Why 10s: well under the CLI's 60s request timeout even when several Codex homes probe slowly.
const STALE_USAGE_WAIT_MS = 10_000

async function refreshExplicitProviderUsage(
  rateLimits: RateLimitService | null,
  provider: ExplicitUsageRefreshProvider
): Promise<void> {
  if (!rateLimits) {
    return
  }
  if (provider === 'claude' || provider === 'codex') {
    const state = await rateLimits.getState()
    await Promise.all(
      provider === 'claude'
        ? [
            rateLimits.refreshClaudeForTarget(state.claudeTarget, true),
            rateLimits.fetchInactiveClaudeAccountsOnOpen(false, true)
          ]
        : [
            rateLimits.refreshCodexForTarget(state.codexTarget, true),
            rateLimits.fetchInactiveCodexAccountsOnOpen()
          ]
    )
    return
  }
  const byProvider: Record<
    Exclude<ExplicitUsageRefreshProvider, 'claude' | 'codex'>,
    () => Promise<unknown>
  > = {
    antigravity: async () => {
      await rateLimits.refreshAntigravity({ allowDisabled: false })
      void rateLimits.fetchInactiveAntigravityAccountsOnOpen(true).catch(() => {})
    },
    kimi: () => rateLimits.refreshKimi(),
    grok: () => rateLimits.refreshGrok(),
    cursor: () => rateLimits.refreshCursor(),
    copilot: () => rateLimits.refreshCopilot(),
    'opencode-go': () => rateLimits.refreshOpenCodeGo(),
    zcode: () => rateLimits.refreshZcode(),
    deepseek: () => rateLimits.refreshDeepSeek()
  }
  await byProvider[provider]()
}

const ACCOUNT_METHOD_DEFINITIONS = [
  // Only the owning desktop pushes this host's account launch environment, including WSL.
  defineMethod({
    name: 'accounts.setHostLaunchEnv',
    ...notShared('accounts-admin'),
    params: HostAccountLaunchEnvParams,
    handler: async (params, { runtime, clientKind }) => {
      if (clientKind === 'mobile') {
        throw new Error('Only the Orca desktop that owns this host can set its accounts.')
      }
      runtime.setHostAccountLaunchEnv(params)
      return {}
    }
  }),
  defineMethod({
    name: 'accounts.list',
    ...notShared('workspace'),
    params: ListAccountsParams,
    handler: async (params, { runtime }) => {
      // Refresh before replying: unfocused desktop polling and unopened account caches can leave mobile usage stale.
      if (params.refreshProvider) {
        await refreshExplicitProviderUsage(runtime.getUsageRateLimits(), params.refreshProvider)
      } else if (params.refreshUsage) {
        await runtime.refreshAccountsForMobile(params.displayedAccounts)
      } else if (params.refreshStaleUsage) {
        // Slow inactive-account probes keep running; the caller gets what settled in time.
        await withTimeout(
          runtime.refreshAccountsForMobileSubscriber(),
          STALE_USAGE_WAIT_MS,
          undefined
        )
      }
      return runtime.getAccountsSnapshot()
    }
  }),
  ACCOUNT_SUBSCRIPTION_METHOD,
  defineMethod({
    name: 'accounts.unsubscribe',
    ...notShared('workspace'),
    params: AccountsUnsubscribeParams,
    handler: async (params, { runtime }) => {
      runtime.cleanupSubscription(params.subscriptionId)
      return { unsubscribed: true }
    }
  })
]

// The desktop's launch-env push and unsubscribes never touch the account services.
const ACCOUNT_SERVICE_FREE_METHODS: ReadonlySet<string> = new Set([
  'accounts.setHostLaunchEnv',
  'accounts.unsubscribe'
])

export const ACCOUNT_METHODS = ACCOUNT_METHOD_DEFINITIONS.map((method) =>
  ACCOUNT_SERVICE_FREE_METHODS.has(method.name)
    ? method
    : { ...method, requires: ['accounts'] satisfies OrcadFeature[] }
)
