import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { fetchCodexRateLimits } from '../providers/codex/codex-fetcher'
import { fetchKimiRateLimits } from '../providers/kimi/kimi-fetcher'
import { RateLimitService } from './rate-limit-service'

const { unavailable } = vi.hoisted(() => ({
  unavailable:
    (provider: ProviderRateLimits['provider']) => async (): Promise<ProviderRateLimits> => ({
      provider,
      session: null,
      weekly: null,
      updatedAt: Date.now(),
      error: null,
      status: 'unavailable'
    })
}))

vi.mock('../providers/codex/codex-fetcher', () => ({
  fetchCodexRateLimits: vi.fn()
}))
vi.mock('../providers/opencode-go/opencode-go-usage-source-selection', () => ({
  fetchOpenCodeGoUsage: unavailable('opencode-go')
}))
vi.mock('../providers/kimi/kimi-fetcher', () => ({ fetchKimiRateLimits: vi.fn() }))
vi.mock('../providers/minimax/minimax-fetcher', () => ({
  fetchMiniMaxRateLimits: unavailable('minimax')
}))
vi.mock('../providers/grok/grok-fetcher', () => ({ fetchGrokRateLimits: unavailable('grok') }))
vi.mock('../providers/grok/grok-auth', () => ({
  readGrokAuthSession: () => ({ status: 'missing' })
}))
vi.mock('../providers/antigravity/antigravity-usage-fetcher', () => ({
  fetchAntigravityRateLimits: unavailable('antigravity')
}))
vi.mock('../providers/cursor/cursor-fetcher', () => ({
  fetchCursorRateLimits: unavailable('cursor')
}))
vi.mock('../providers/cursor/cursor-auth', () => ({
  readCursorAuthSession: async () => ({ status: 'missing' })
}))
vi.mock('../providers/zcode/zcode-usage-fetcher', () => ({
  fetchZcodeRateLimits: unavailable('zcode')
}))
vi.mock('../providers/muse/muse-usage-fetcher', () => ({
  fetchMuseRateLimits: unavailable('muse')
}))
vi.mock('../providers/copilot/copilot-fetcher', () => ({
  fetchCopilotRateLimits: async () => ({
    configured: false,
    rateLimits: await unavailable('copilot')()
  })
}))
vi.mock('../../minimax/minimax-cookie-store', () => ({
  hasMiniMaxSessionCookie: async () => false
}))
vi.mock('../../minimax/minimax-api-key-store', () => ({ hasMiniMaxApiKey: async () => false }))
vi.mock('../../zcode/zcode-plan-api-key-store', () => ({ hasZcodePlanApiKey: async () => false }))

const start = Date.parse('2026-11-22T12:00:00Z')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(start)
  vi.mocked(fetchCodexRateLimits).mockReset().mockImplementation(unavailable('codex'))
  vi.mocked(fetchKimiRateLimits).mockReset().mockImplementation(unavailable('kimi'))
})

afterEach(() => {
  vi.useRealTimers()
})

function reading(
  provider: ProviderRateLimits['provider'],
  usedPercent: number
): ProviderRateLimits {
  return {
    provider,
    session: { usedPercent, windowMinutes: 300, resetsAt: null, resetDescription: null },
    weekly: null,
    updatedAt: Date.now(),
    error: null,
    status: 'ok'
  }
}

it('publishes local usage without a window activation and limits repeated owner returns', async () => {
  let usedPercent = 10
  vi.mocked(fetchKimiRateLimits).mockImplementation(async () => reading('kimi', usedPercent))
  const service = new RateLimitService()
  let published: RateLimitState | undefined
  let focused = true
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    isFocused: () => focused,
    webContents: {
      send: (_channel: string, state: RateLimitState) => {
        published = state
      }
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: attach uses only the window methods above.
  service.attach(window as unknown as BrowserWindow)

  try {
    expect((await service.refresh()).kimi?.session?.usedPercent).toBe(10)

    usedPercent = 60
    vi.setSystemTime(start + 360_000)
    await expect(service.refreshOnOwnerReturn()).resolves.toBeUndefined()
    expect((await service.getState()).kimi?.session?.usedPercent).toBe(60)
    await vi.waitFor(() => expect(published?.kimi?.session?.usedPercent).toBe(60))

    usedPercent = 80
    // An unwatched return stamps the interval while leaving the stale reading eligible for refresh.
    focused = false
    vi.setSystemTime(start + 720_000)
    await service.refreshOnOwnerReturn()
    focused = true
    vi.setSystemTime(start + 780_000)
    await service.refreshOnOwnerReturn()
    expect((await service.getState()).kimi?.session?.usedPercent).toBe(60)

    vi.setSystemTime(start + 1_020_000)
    await service.refreshOnOwnerReturn()
    expect((await service.getState()).kimi?.session?.usedPercent).toBe(80)

    usedPercent = 90
    focused = false
    vi.setSystemTime(start + 1_680_000)
    await service.refreshOnOwnerReturn()
    focused = true
    vi.setSystemTime(start + 1_380_000)
    await service.refreshOnOwnerReturn()
    expect((await service.getState()).kimi?.session?.usedPercent).toBe(90)

    usedPercent = 95
    vi.setSystemTime(start + 1_680_000)
    await service.refreshOnOwnerReturn()
    expect((await service.getState()).kimi?.session?.usedPercent).toBe(95)
  } finally {
    service.stop()
  }
})

it('preserves a Codex reading when its home becomes gated during a full read', async () => {
  const service = new RateLimitService()
  const codex = vi.mocked(fetchCodexRateLimits)
  const kimi = vi.mocked(fetchKimiRateLimits)
  let gated = false
  service.setCodexHomePathResolver(() =>
    gated ? { kind: 'skip' } : { kind: 'ready', codexHomePath: null }
  )

  try {
    codex.mockImplementation(async () => reading('codex', 36))
    kimi.mockImplementation(async () => reading('kimi', 10))
    expect((await service.refresh()).codex?.session?.usedPercent).toBe(36)

    vi.setSystemTime(start + 290_000)
    codex.mockImplementationOnce(async () => {
      gated = true
      return reading('codex', 67)
    })
    expect((await service.refresh()).codex?.session?.usedPercent).toBe(36)

    vi.setSystemTime(start + 305_000)
    kimi.mockImplementation(async () => reading('kimi', 60))
    expect((await service.refreshIfStale()).kimi?.session?.usedPercent).toBe(10)

    vi.setSystemTime(start + 590_000)
    gated = false
    codex.mockImplementation(async () => reading('codex', 72))
    expect((await service.refreshIfStale()).codex?.session?.usedPercent).toBe(72)
  } finally {
    service.stop()
  }
})

it('immediately retries unavailable Codex when its host auth.json appears before MIN_REFETCH_MS', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'loom-codex-cred-watch-'))
  const service = new RateLimitService()
  const codex = vi.mocked(fetchCodexRateLimits)
  service.setCodexHomePathResolver(() => ({ kind: 'ready', codexHomePath: dir }))

  try {
    codex.mockImplementation(async () => ({
      provider: 'codex',
      session: null,
      weekly: null,
      updatedAt: Date.now(),
      error: 'Codex not signed in',
      status: 'unavailable'
    }))
    expect((await service.refresh()).codex?.status).toBe('unavailable')
    expect(codex).toHaveBeenCalledTimes(1)

    // Unchanged missing auth.json stays debounced.
    vi.setSystemTime(start + 10_000)
    await service.refreshIfStale()
    expect(codex).toHaveBeenCalledTimes(1)

    // External `codex login` creates auth.json -> next refreshIfStale recovers immediately.
    writeFileSync(join(dir, 'auth.json'), '{"tokens":{}}')
    codex.mockImplementation(async () => reading('codex', 28))
    vi.setSystemTime(start + 20_000)
    expect((await service.refreshIfStale()).codex?.session?.usedPercent).toBe(28)
    expect(codex).toHaveBeenCalledTimes(2)
  } finally {
    service.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('preserves Kimi usage past 30m during delegated-refresh-required and recovers via refreshKimi', async () => {
  const service = new RateLimitService()
  const kimi = vi.mocked(fetchKimiRateLimits)

  try {
    kimi.mockImplementation(async () => ({
      ...reading('kimi', 34),
      weekly: {
        usedPercent: 18,
        windowMinutes: 10_080,
        resetsAt: start + 2 * 24 * 60 * 60 * 1000,
        resetDescription: null
      }
    }))
    expect((await service.refresh()).kimi?.weekly?.usedPercent).toBe(18)

    // After 45m (> 30m generic stale threshold, < 24h long threshold), Kimi's 15m OAuth token expires.
    vi.setSystemTime(start + 45 * 60 * 1000)
    kimi.mockImplementation(async () => ({
      provider: 'kimi',
      session: null,
      weekly: null,
      updatedAt: Date.now(),
      error: 'Kimi session expired — run kimi on the computer running Loom, then retry usage.',
      status: 'error',
      usageMetadata: { failureKind: 'delegated-refresh-required', source: 'oauth' }
    }))
    const afterExpiry = await service.refresh()
    expect(afterExpiry.kimi?.status).toBe('error')
    expect(afterExpiry.kimi?.weekly?.usedPercent).toBe(18)

    // Explicit refreshKimi forces a fresh Kimi-only check and clears the stale error once token renews.
    kimi.mockImplementation(async () => reading('kimi', 52))
    const refreshed = await service.refreshKimi()
    expect(refreshed.kimi?.status).toBe('ok')
    expect(refreshed.kimi?.session?.usedPercent).toBe(52)
  } finally {
    service.stop()
  }
})
