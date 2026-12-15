import {
  installCatalogReleaseWithApproval,
  readPreviewAccessGrowth
} from '../../plugins/catalog/plugin-update-approval'
import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { PLUGIN_COMMIT_PATTERN } from '../../../shared/plugins/installation/plugin-install-lockfile'
import { isQualifiedPluginKey } from '../../../shared/plugins/frames/plugin-tab-key'
import { pluginMarketplaceGitSourceSchema } from '../../../shared/plugins/catalog/plugin-marketplace'
import type { PluginMarketplaceInstaller } from '../../plugins/catalog/plugin-marketplace-installer'
import type { PluginMarketplaceService } from '../../plugins/catalog/plugin-marketplace-service'
import { PLUGIN_MARKETPLACE_SOURCE_ID_PATTERN } from '../../plugins/catalog/plugin-marketplace-store'
import type { PluginService } from '../../plugins/plugin-service'
import type { PluginAutoUpdater } from '../../plugins/catalog/plugin-auto-updater'
import { pluginViewListing } from '../../plugins/catalog/plugin-marketplace-projection'
import type { PluginUpdateReviewNotices } from '../../plugins/catalog/plugin-update-review-notices'
import type {
  PluginAutoUpdateState,
  PluginUpdateReviewNotice
} from '../../../shared/plugins/catalog/plugin-update-policy'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { pluginFileTypeSchema } from '../../../shared/plugins/contributions/plugin-file-type'
import { findPluginFileTypeSuggestion } from '../../plugins/catalog/plugin-file-type-suggestion'

export type PluginMarketplaceHandlerServices = {
  marketplace: PluginMarketplaceService
  installer: PluginMarketplaceInstaller
  autoUpdater?: Pick<PluginAutoUpdater, 'getState'>
  reviewNotices?: Pick<PluginUpdateReviewNotices, 'take'>
}

/** The consent write path (applyPluginConsent), bound to the store by the caller. */
export type PluginApproveConsent = (pluginKey: string, reviewedFingerprint: string) => Promise<void>

const sourceIdSchema = lazyZodSchema(() => z.string().regex(PLUGIN_MARKETPLACE_SOURCE_ID_PATTERN))
const removeMarketplaceSchema = lazyZodSchema(() => z.strictObject({ sourceId: sourceIdSchema }))
const refreshMarketplaceSchema = lazyZodSchema(() =>
  z.strictObject({ sourceId: sourceIdSchema.optional() })
)
const marketplacePluginSchema = lazyZodSchema(() =>
  z.strictObject({
    marketplaceSourceId: sourceIdSchema,
    pluginKey: z.string().refine(isQualifiedPluginKey, 'invalid qualified plugin key')
  })
)
const installMarketplacePluginSchema = lazyZodSchema(() =>
  marketplacePluginSchema.extend({
    marketplaceCommit: z.string().regex(PLUGIN_COMMIT_PATTERN),
    resolvedCommit: z.string().regex(PLUGIN_COMMIT_PATTERN),
    /** Ask main to approve in the same step if the installed plugin is content only. */
    enableIfData: z.literal(true).optional(),
    /** The preview's consentFingerprint: one-click approves only these exact bytes. */
    expectedFingerprint: z.string().min(1).max(256).optional(),
    /** The page was opened from an `loom://plugins/...` link; only labels install telemetry. */
    fromInstallLink: z.literal(true).optional()
  })
)
const installedPluginSchema = lazyZodSchema(() =>
  z.strictObject({
    pluginKey: z.string().refine(isQualifiedPluginKey, 'invalid qualified plugin key')
  })
)

export function registerPluginMarketplaceHandlers(
  pluginService: PluginService,
  services: PluginMarketplaceHandlerServices,
  getSettings: () => GlobalSettings,
  approveConsent: PluginApproveConsent,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  // Why cached only: this runs on every file open, which must never wait on a catalog fetch.
  ipc.handle('plugins:suggestForFileType', async (_event, fileType: unknown, purpose: unknown) => {
    const parsed = pluginFileTypeSchema.safeParse(fileType)
    if (!parsed.success) {
      return null
    }
    return findPluginFileTypeSuggestion({
      fileType: parsed.data,
      purpose: purpose === 'editor' ? 'editor' : 'open',
      settings: getSettings(),
      listings: await services.marketplace.listCachedPlugins(),
      installed: pluginService.getDiscovered()
    })
  })
  ipc.handle('plugins:listMarketplaces', () => services.marketplace.listSources())
  ipc.handle('plugins:addMarketplace', async (_event, args: unknown) => {
    const source = pluginMarketplaceGitSourceSchema.parse(args)
    return services.marketplace.addSource(source)
  })
  ipc.handle('plugins:removeMarketplace', async (_event, args: unknown) => {
    const { sourceId } = removeMarketplaceSchema.parse(args)
    await services.marketplace.removeSource(sourceId)
    return services.marketplace.listSources()
  })
  ipc.handle('plugins:refreshMarketplaces', async (_event, args: unknown) => {
    const { sourceId } = refreshMarketplaceSchema.parse(args ?? {})
    return sourceId
      ? [await services.marketplace.refreshSource(sourceId)]
      : services.marketplace.refreshAll()
  })
  ipc.handle('plugins:listMarketplacePlugins', async () => {
    return (await services.marketplace.listPlugins()).map(pluginViewListing)
  })
  ipc.handle('plugins:previewMarketplacePlugin', async (_event, args: unknown) => {
    const parsed = marketplacePluginSchema.parse(args)
    return services.installer.preview(parsed.marketplaceSourceId, parsed.pluginKey)
  })
  ipc.handle('plugins:installMarketplacePlugin', async (_event, args: unknown) => {
    const { enableIfData, expectedFingerprint, fromInstallLink, ...identity } =
      installMarketplacePluginSchema.parse(args)
    return installCatalogReleaseWithApproval({
      pluginKey: identity.pluginKey,
      pluginService,
      install: () =>
        services.installer.install(identity, {
          trigger: fromInstallLink ? 'deep_link' : 'catalog'
        }),
      approve: approveConsent,
      ...(enableIfData ? { enableIfData: { expectedFingerprint } } : {})
    })
  })
  ipc.handle('plugins:previewMarketplaceUpdate', async (_event, args: unknown) => {
    const { pluginKey } = installedPluginSchema.parse(args)
    const preview = await services.installer.previewInstalledUpdate(pluginKey)
    const installed = pluginService.findValidPlugin(pluginKey)
    if (!installed) {
      return preview
    }
    return { ...preview, accessGrowth: await readPreviewAccessGrowth(installed, preview) }
  })
  ipc.handle(
    'plugins:getAutoUpdateState',
    (): PluginAutoUpdateState =>
      services.autoUpdater?.getState() ?? { updated: {}, needsReview: {} }
  )
  ipc.handle(
    'plugins:takeUpdateReviewNotices',
    (): Promise<PluginUpdateReviewNotice[]> => services.reviewNotices?.take() ?? Promise.resolve([])
  )
  // Why never rejects: counts are decoration; a failure just hides them.
  ipc.handle('plugins:getInstallCounts', (): Promise<Record<string, number>> => Promise.resolve({}))
  ipc.handle('plugins:getRollbackVersion', (_event, args: unknown) => {
    const { pluginKey } = installedPluginSchema.parse(args)
    return services.installer.rollbackVersion(pluginKey)
  })
  ipc.handle('plugins:rollbackMarketplacePlugin', async (_event, args: unknown) => {
    const { pluginKey } = installedPluginSchema.parse(args)
    await pluginService.deactivatePlugin(pluginKey)
    const result = await services.installer.rollback(pluginKey)
    if (result.ok) {
      await pluginService.refresh()
    }
    return result
  })
}
