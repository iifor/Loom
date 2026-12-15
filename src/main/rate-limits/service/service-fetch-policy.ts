import { usageSignedOutAt } from '../../../shared/agent-usage/rate-limits/usage-sign-out'
import { RateLimitServiceLiveUsage } from './service-live-usage'
import { hasUsageWindows, withoutResetWindows } from './service-result-policy'
import {
  normalizeClaudeConfigDir,
  type ActiveRateLimitProvider,
  type GatedUsageProvider,
  type ProviderUsagePolicy
} from './service-types'
import { providerDisabledUsageSnapshot } from './disabled-usage-snapshot'
import type { ClaudeRuntimeAuthPreparation } from '../../claude-accounts/runtime-auth/runtime-auth-types'
import type { NormalizedClaudeAccountSelectionTarget } from '../../claude-accounts/selection/runtime-selection'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { claudeUsageAwaitingSession } from '../providers/claude/claude-usage-result'
import { readUserClaudeConfigDir } from '../../claude-accounts/profiles/claude-profile-paths'
import { getClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-installed-router'

import type {
  LiveUsageAccountResolver,
  LiveUsageProvider
} from '../../providers/accounts/provider-live-usage-accounts'
import { HOST_SYSTEM_DEFAULT_USAGE_IDS } from '../../../shared/agent-accounts/host-system-default-usage'
import type { ClaudeStatusLineRateLimits } from '../../../shared/agent-usage/rate-limits/claude-statusline-rate-limits'
import {
  buildUsageReadingSeriesKey,
  LOCAL_USAGE_READINGS_HOST_ID
} from '../../../shared/agent-usage/rate-limits/usage-readings-types'
import type { UsageReadingsStore } from '../readings/usage-readings-store'
import type { RateLimitWindow } from '../../../shared/agent-usage/rate-limits/rate-limit-types'

type LiveUsageAccount = NonNullable<ReturnType<LiveUsageAccountResolver>>

export abstract class RateLimitServiceFetchPolicy extends RateLimitServiceLiveUsage {
  setLiveUsageAccountResolver(resolver: LiveUsageAccountResolver): void {
    this.resolveLiveUsageAccount = resolver
  }

  private bindUsage<T>(
    provider: LiveUsageProvider,
    home: string,
    receive: (event: T, slot: LiveUsageAccount) => void
  ): ((event: T) => void) | undefined {
    const launched = this.resolveLiveUsageAccount(provider, home)
    if (!launched?.account.accountId) {
      return undefined
    }
    return (event) => {
      if (
        !this.accountUsageDeltasEnabled() ||
        this.publicationStopped ||
        !this.isProviderUsageEnabled(provider)
      ) {
        return
      }
      const current = this.resolveLiveUsageAccount(provider, home)
      if (
        current?.account.accountId === launched.account.accountId &&
        current.credentialRevision === launched.credentialRevision
      ) {
        receive(event, current)
      }
    }
  }

  override setReadingsStore(store: UsageReadingsStore | null): void {
    super.setReadingsStore(store)
    if (!store) {
      return
    }
    void this.hydratePersistedClaudeUsage(store)
  }

  private async hydratePersistedClaudeUsage(store: UsageReadingsStore): Promise<void> {
    try {
      const snapshot = await store.getSnapshot(LOCAL_USAGE_READINGS_HOST_ID)
      if (
        this.publicationStopped ||
        this.liveClaudeUsage ||
        !this.isProviderUsageEnabled('claude') ||
        (this.lastClaudeAuthSnapshot && this.lastClaudeAuthSnapshot.provenance !== 'system')
      ) {
        return
      }
      const now = Date.now()
      const readWindow = (
        metric: 'session' | 'weekly',
        fallbackMinutes: number
      ): RateLimitWindow | null => {
        const key = buildUsageReadingSeriesKey(
          LOCAL_USAGE_READINGS_HOST_ID,
          'claude',
          'default',
          metric
        )
        const series = snapshot.series[key]
        const latest = series?.points.at(-1)
        if (!latest) {
          return null
        }
        const resetsAt = latest[2] !== null ? latest[2] * 1000 : null
        if (resetsAt !== null && resetsAt <= now) {
          return null
        }
        return {
          usedPercent: latest[1],
          windowMinutes: series.windowMinutes || fallbackMinutes,
          resetsAt,
          resetDescription: null
        }
      }
      const session = readWindow('session', 300)
      const weekly = readWindow('weekly', 10080)
      if (!session && !weekly) {
        return
      }
      const hydrated: ProviderRateLimits = {
        provider: 'claude',
        session,
        weekly,
        updatedAt: now,
        error: null,
        status: 'ok',
        usageMetadata: {
          source: 'live-session',
          lastSuccessfulSource: 'live-session',
          authProvenance: 'system'
        }
      }
      this.liveClaudeUsage = hydrated
      this.applyLiveUsage(hydrated, 'claude', null, true)
    } catch {
      // Missing or unreadable history cache simply waits for the next live session report.
    }
  }

  bindClaudeRateLimits(
    home: string,
    accountId: string | null
  ): ((event: ClaudeStatusLineRateLimits) => void) | undefined {
    if (accountId === null) {
      return (event) => {
        if (this.publicationStopped || !this.isProviderUsageEnabled('claude')) {
          return
        }
        if (!this.lastClaudeAuthSnapshot) {
          this.lastClaudeAuthSnapshot = {
            configDir: normalizeClaudeConfigDir(event.configDir),
            home,
            provenance: 'system',
            readingAccount: undefined
          }
        }
        if (this.lastClaudeAuthSnapshot.provenance !== 'system') {
          return
        }
        this.ingestLiveClaudeRateLimits({
          ...event,
          configDir: this.lastClaudeAuthSnapshot.configDir
        })
      }
    }
    return this.bindUsage<ClaudeStatusLineRateLimits>('claude', home, (event, slot) => {
      if (slot.account.accountId === accountId) {
        this.acceptLiveClaudeRateLimits(event, slot)
      }
    })
  }

  protected getProviderUsagePolicy(provider: GatedUsageProvider): ProviderUsagePolicy {
    return this.providerUsageGate.getPolicy(provider, this.usageViewers > 0)
  }

  protected isProviderUsageEnabled(provider: GatedUsageProvider): boolean {
    return this.providerUsageGate.isEnabled(provider, this.usageViewers > 0)
  }

  protected isProviderActiveForPolling(provider: ActiveRateLimitProvider): boolean {
    return this.providerUsageGate.isActiveForPolling(provider, this.usageViewers > 0)
  }

  protected providerUsageAbortSignal(provider: GatedUsageProvider): AbortSignal {
    return this.providerUsageGate.signal(provider)
  }

  protected providerUsageFetchSignal(
    provider: GatedUsageProvider,
    cycleSignal: AbortSignal
  ): AbortSignal {
    return this.providerUsageGate.fetchSignal(provider, cycleSignal)
  }

  protected abortProviderUsage(provider: GatedUsageProvider): void {
    this.providerUsageGate.abort(provider)
  }

  protected liveClaudeReading(): ProviderRateLimits {
    const live = this.liveClaudeUsage ? withoutResetWindows(this.liveClaudeUsage, Date.now()) : null
    return live?.session || live?.weekly ? live : claudeUsageAwaitingSession()
  }

  protected claudeStateAtCycleStart(limits: ProviderRateLimits | null): ProviderRateLimits {
    if (!this.isProviderUsageEnabled('claude')) {
      return limits?.updatedAt ? limits : providerDisabledUsageSnapshot('claude')
    }
    return this.liveClaudeReading()
  }

  // Retry-After remains binding even when live posts restore ok display; early polls waste budget and prolong 429s.
  protected isRetryAfterActive(limits: ProviderRateLimits | null): boolean {
    return Boolean(limits?.usageMetadata?.retryAtMs && limits.usageMetadata.retryAtMs > Date.now())
  }

  // User refreshes can retry after an interactive sign-in.
  protected shouldSkipAutomatedFetch(
    provider: ActiveRateLimitProvider,
    limits: ProviderRateLimits | null
  ): boolean {
    return provider === 'antigravity' && this.isRetryAfterActive(limits)
  }

  protected hasOutgoingAccountUsage(provider: LiveUsageProvider, accountId: string): boolean {
    const reading = this.state[provider]
    const source =
      reading?.usageMetadata?.readingAccount ?? reading?.usageMetadata?.attemptedAccount
    return (
      !!reading &&
      (hasUsageWindows(reading) || usageSignedOutAt(reading) !== undefined) &&
      (!source || (source.accountId ?? HOST_SYSTEM_DEFAULT_USAGE_IDS[provider]) === accountId)
    )
  }

  protected rememberClaudeAuthSnapshot(
    authPreparation: ClaudeRuntimeAuthPreparation | undefined,
    claudeGeneration: number,
    claudeTarget: NormalizedClaudeAccountSelectionTarget
  ): void {
    // A switch during resolver await invalidates attribution; never restore the outgoing configDir.
    if (
      claudeGeneration !== this.claudeFetchGeneration ||
      !this.isSameClaudeTarget(claudeTarget, this.claudeFetchTarget)
    ) {
      return
    }
    const snapshot = {
      // System Default uses the user config folder without injecting a managed one.
      configDir: normalizeClaudeConfigDir(
        authPreparation?.envPatch.CLAUDE_CONFIG_DIR ??
          getClaudeProfileRouter()?.userConfigDir() ??
          readUserClaudeConfigDir(process.env)
      ),
      home: authPreparation?.configDir,
      provenance: authPreparation?.provenance ?? 'system',
      readingAccount: authPreparation?.readingAccount
    }
    if (
      this.liveClaudeUsage?.usageMetadata?.authProvenance !== snapshot.provenance ||
      (this.lastClaudeAuthSnapshot && snapshot.configDir !== this.lastClaudeAuthSnapshot.configDir)
    ) {
      this.liveClaudeUsage = null
    }
    this.lastClaudeAuthSnapshot = snapshot
  }
}
