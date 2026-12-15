import {
  OFFICIAL_MARKETPLACE_GIT_SOURCE,
  isOfficialMarketplaceGitSource,
  isSameGitRepository,
  pluginMarketplaceGitSourceSchema,
  type PluginMarketplaceEntry,
  type PluginMarketplaceGitSource
} from '../../../shared/plugins/catalog/plugin-marketplace'
import type { PluginMarketplaceFetchResult } from './plugin-marketplace-fetch'
import {
  marketplaceSourceId,
  PLUGIN_MARKETPLACE_SOURCE_LIMIT,
  PluginMarketplaceStore,
  type PluginMarketplaceCachedSnapshot,
  type PluginMarketplaceRegisteredSource
} from './plugin-marketplace-store'
import type {
  PluginBlockNotice,
  PluginKillListEntry
} from '../../../shared/plugins/catalog/plugin-kill-list'
import type { PluginImageCache } from '../media/plugin-image-cache'
import {
  cacheValidatedMarketplace,
  pruneMarketplaceImageCache,
  readMarketplaceSnapshots,
  saveMarketplaceSnapshot
} from './plugin-marketplace-provenance'
import { COMMUNITY_MARKETPLACE_GIT_SOURCE } from '../../../shared/plugins/catalog/plugin-install-link'
import type { LoomCloudCapabilities } from '../../../shared/loom-profiles/loom-cloud-capabilities'
import { PluginMarketplaceTeamPolicy } from './plugin-marketplace-team-policy'
import { pluginMarketplaceErrorMessage } from './plugin-marketplace-error-message'
import {
  pluginMarketplaceListing,
  pluginMarketplaceSourceState,
  type PluginMarketplaceListing,
  type PluginMarketplaceSourceState
} from './plugin-marketplace-projection'
export type {
  PluginMarketplaceListing,
  PluginMarketplaceSourceState
} from './plugin-marketplace-projection'

type MarketplaceFetcher = (
  source: PluginMarketplaceRegisteredSource,
  cachedSnapshot?: PluginMarketplaceCachedSnapshot | null
) => Promise<PluginMarketplaceFetchResult>

export class PluginMarketplaceService {
  private readonly store: PluginMarketplaceStore
  private readonly fetcher: MarketplaceFetcher
  private readonly getKillListEntry: (
    pluginKey: string
  ) => (PluginKillListEntry & PluginBlockNotice) | null
  private readonly hostVersion: string | null
  private readonly imageCache: PluginImageCache | null
  private readonly inFlightRefreshes = new Map<string, Promise<PluginMarketplaceSourceState>>()
  private readonly sourceErrors = new Map<string, string>()
  private readonly teamPolicy: PluginMarketplaceTeamPolicy

  constructor(options: {
    pluginsDataDir: string
    fetcher?: MarketplaceFetcher
    store?: PluginMarketplaceStore
    getKillListEntry?: (pluginKey: string) => (PluginKillListEntry & PluginBlockNotice) | null
    /** Picks which of an entry's releases to offer; without it the newest is offered. */
    hostVersion?: string
    imageCache?: PluginImageCache
    getTeamCapabilities?: () => LoomCloudCapabilities | undefined
  }) {
    this.hostVersion = options.hostVersion ?? null
    this.imageCache = options.imageCache ?? null
    this.store = options.store ?? new PluginMarketplaceStore(options.pluginsDataDir)
    this.fetcher =
      options.fetcher ??
      (async (source, cachedSnapshot) =>
        (await import('./plugin-marketplace-fetch')).fetchPluginMarketplace(source, {
          cachedSnapshot: cachedSnapshot ?? null,
          imageCache: this.imageCache
        }))
    this.getKillListEntry = options.getKillListEntry ?? (() => null)
    this.teamPolicy = new PluginMarketplaceTeamPolicy(options.getTeamCapabilities)
  }

  async listSources(): Promise<PluginMarketplaceSourceState[]> {
    const sources = await this.teamPolicy.list(this.store)
    return Promise.all(
      sources.map(async (source) => {
        let error = this.sourceErrors.get(source.id)
        const snapshot = await this.store.readSnapshot(source.id).catch((cause) => {
          error = pluginMarketplaceErrorMessage(cause)
          return null
        })
        return pluginMarketplaceSourceState(source, snapshot, error, this.teamPolicy)
      })
    )
  }

  async addSource(source: PluginMarketplaceGitSource): Promise<PluginMarketplaceSourceState> {
    const parsedSource = pluginMarketplaceGitSourceSchema.parse(source)
    if (!this.teamPolicy.allows(parsedSource)) {
      throw new Error('This plugin catalog is turned off by your team.')
    }
    const sourceId = marketplaceSourceId(parsedSource)
    const existing = (await this.store.listSources()).find((candidate) => candidate.id === sourceId)
    const candidate: PluginMarketplaceRegisteredSource = existing ?? {
      id: sourceId,
      source: parsedSource,
      addedAt: Date.now()
    }
    const fetched = await this.fetchAndValidate(candidate)
    if (!this.teamPolicy.allows(parsedSource)) {
      throw new Error('This plugin catalog is turned off by your team.')
    }
    const registered = existing ?? (await this.store.addSource(parsedSource, candidate.addedAt))
    try {
      const snapshot = await saveMarketplaceSnapshot(
        this.store,
        registered,
        fetched,
        this.imageCache
      )
      this.sourceErrors.delete(registered.id)
      return pluginMarketplaceSourceState(registered, snapshot, undefined, this.teamPolicy)
    } catch (error) {
      if (!existing) {
        await this.store.removeSource(registered.id).catch(() => undefined)
      }
      throw error
    }
  }

  allowsSource(source: PluginMarketplaceGitSource): boolean {
    return this.teamPolicy.allows(source)
  }

  async removeSource(sourceId: string): Promise<boolean> {
    if (this.teamPolicy.isManaged(sourceId)) {
      throw new Error('This plugin catalog is managed by your team.')
    }
    const source = (await this.store.listSources()).find((candidate) => candidate.id === sourceId)
    if (source && isOfficialMarketplaceGitSource(source.source.url)) {
      throw new Error('the official marketplace is managed by Loom and cannot be removed')
    }
    const removed = await this.store.removeSource(sourceId)
    if (removed) {
      this.sourceErrors.delete(sourceId)
      void pruneMarketplaceImageCache(this.store, this.imageCache).catch(() => undefined)
    }
    return removed
  }

  async refreshSource(sourceId: string): Promise<PluginMarketplaceSourceState> {
    const inFlight = this.inFlightRefreshes.get(sourceId)
    if (inFlight) {
      return inFlight
    }
    const refresh = this.performRefresh(sourceId).finally(() => {
      if (this.inFlightRefreshes.get(sourceId) === refresh) {
        this.inFlightRefreshes.delete(sourceId)
      }
    })
    this.inFlightRefreshes.set(sourceId, refresh)
    return refresh
  }

  async refreshAll(): Promise<PluginMarketplaceSourceState[]> {
    const registered = await this.store.listSources()
    let available = PLUGIN_MARKETPLACE_SOURCE_LIMIT - registered.length
    if (
      available > 0 &&
      this.teamPolicy.allows(OFFICIAL_MARKETPLACE_GIT_SOURCE) &&
      !registered.some(({ source }) => this.teamPolicy.isDefaultOfficialSource(source))
    ) {
      await this.store.addSource(OFFICIAL_MARKETPLACE_GIT_SOURCE)
      available--
    }
    if (
      available > 0 &&
      this.teamPolicy.allows(COMMUNITY_MARKETPLACE_GIT_SOURCE) &&
      !(await this.store.hasSeededDefault('community'))
    ) {
      if (
        !registered.some(({ source }) =>
          isSameGitRepository(source.url, COMMUNITY_MARKETPLACE_GIT_SOURCE.url)
        )
      ) {
        await this.store.addSource(COMMUNITY_MARKETPLACE_GIT_SOURCE)
      }
      await this.store.markDefaultSeeded('community')
    }
    const sources = await this.teamPolicy.list(this.store)
    // A failed source records its own error and must not hide other catalogs' fresh listings.
    await Promise.allSettled(sources.map(({ id }) => this.refreshSource(id)))
    return this.listSources()
  }

  async listPlugins(): Promise<PluginMarketplaceListing[]> {
    return (await this.listCachedPlugins()).sort((left, right) =>
      `${left.pluginKey}\0${left.marketplaceSourceId}`.localeCompare(
        `${right.pluginKey}\0${right.marketplaceSourceId}`
      )
    )
  }

  /** The cached catalogs of the sources the team allows, without waiting on any fetch. */
  async listCachedSnapshots(): ReturnType<typeof readMarketplaceSnapshots> {
    return readMarketplaceSnapshots(await this.teamPolicy.list(this.store), this.store)
  }

  /** Listings from the cached catalogs in catalog order, without waiting on any fetch. */
  async listCachedPlugins(pluginKeys?: ReadonlySet<string>): Promise<PluginMarketplaceListing[]> {
    const states = await this.listCachedSnapshots()
    return states.flatMap(({ source, snapshot }) =>
      snapshot.marketplace.plugins
        .filter((entry) => !pluginKeys || pluginKeys.has(entry.id))
        .flatMap((entry) => this.listingFromEntry(source, snapshot, entry) ?? [])
    )
  }

  async findPlugin(
    marketplaceSourceId: string,
    pluginKey: string
  ): Promise<PluginMarketplaceListing | null> {
    const source = (await this.teamPolicy.list(this.store)).find(
      (candidate) => candidate.id === marketplaceSourceId
    )
    if (!source) {
      return null
    }
    const snapshot = await this.store.readSnapshot(source.id)
    const entry = snapshot?.marketplace.plugins.find((plugin) => plugin.id === pluginKey)
    return snapshot && entry ? this.listingFromEntry(source, snapshot, entry) : null
  }

  private async performRefresh(sourceId: string): Promise<PluginMarketplaceSourceState> {
    const source = (await this.teamPolicy.list(this.store)).find(
      (candidate) => candidate.id === sourceId
    )
    if (!source) {
      throw new Error(`unknown marketplace source: ${sourceId}`)
    }
    const cached = await this.store.readSnapshot(source.id).catch(() => null)
    try {
      const fetched = await this.fetchAndValidate(source, cached)
      const snapshot = await saveMarketplaceSnapshot(this.store, source, fetched, this.imageCache)
      this.sourceErrors.delete(source.id)
      return pluginMarketplaceSourceState(source, snapshot, undefined, this.teamPolicy)
    } catch (error) {
      const message = pluginMarketplaceErrorMessage(error)
      this.sourceErrors.set(source.id, message)
      if (!cached) {
        throw error
      }
      return pluginMarketplaceSourceState(source, cached, message, this.teamPolicy)
    }
  }

  private async fetchAndValidate(
    source: PluginMarketplaceRegisteredSource,
    cachedSnapshot?: PluginMarketplaceCachedSnapshot | null
  ): Promise<PluginMarketplaceFetchResult> {
    const fetched = await this.fetcher(source, cachedSnapshot)
    return cacheValidatedMarketplace(source, fetched, this.imageCache)
  }

  private listingFromEntry(
    source: PluginMarketplaceRegisteredSource,
    snapshot: PluginMarketplaceCachedSnapshot,
    entry: PluginMarketplaceEntry
  ): PluginMarketplaceListing | null {
    return pluginMarketplaceListing({
      source,
      snapshot,
      entry,
      hostVersion: this.hostVersion,
      blocked: this.getKillListEntry(entry.id),
      requiredRules: this.teamPolicy.requiredPluginRules(),
      managedByTeams: this.teamPolicy.managedByTeams(source.source)
    })
  }
}
