import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { validRange } from 'semver'
import { pluginMarketplaceGitSourceSchema } from '../plugins/catalog/plugin-marketplace'
import { isQualifiedPluginKey } from '../plugins/manifest/plugin-manifest'
import { compareAppVersions, isValidAppVersion } from '../app-lifecycle/identity/app-version'
import type { LoomCloudCapabilities } from './loom-cloud-capabilities'
import type { LoomProfileAuthStatus } from './loom-profiles'

export const LOOM_CLOUD_TEAM_SETTINGS = 'team_settings'
export const LOOM_CLOUD_DESKTOP_REPORTING = 'desktop.deviceReporting'

export const LOOM_CLOUD_TEAM_POLICY_FLAGS = {
  mobileRelay: 'relay.use',
  bots: 'desktop.bots',
  computerUse: 'desktop.computerUse',
  browserUse: 'desktop.browserUse',
  keepAwake: 'desktop.keepAwake',
  artifactSharing: 'artifacts.share',
  plugins: 'desktop.plugins',
  officialPlugins: 'plugins.official',
  communityPlugins: 'plugins.community',
  allowMemberSources: 'plugins.memberSources'
} as const

export type LoomCloudTeamFeatureFlag =
  (typeof LOOM_CLOUD_TEAM_POLICY_FLAGS)[keyof typeof LOOM_CLOUD_TEAM_POLICY_FLAGS]

export function getGoverningTeamCapabilities(
  capabilities: LoomCloudCapabilities | undefined
): LoomCloudCapabilities | undefined {
  return capabilities?.flags[LOOM_CLOUD_TEAM_SETTINGS] === true &&
    capabilities.teamPolicy?.orgIds?.length
    ? capabilities
    : undefined
}

export function getDesktopReportingOrgIds(
  capabilities: LoomCloudCapabilities | undefined
): string[] {
  if (capabilities?.flags[LOOM_CLOUD_DESKTOP_REPORTING] !== true) {
    return []
  }
  const policy = getGoverningTeamCapabilities(capabilities)?.teamPolicy
  return policy?.reportingOrgIds?.filter((id) => policy.orgIds.includes(id)) ?? []
}

export function isLoomCloudTeamFeatureBlocked(
  auth: LoomProfileAuthStatus | null,
  flag: LoomCloudTeamFeatureFlag
): boolean {
  return getLoomCloudTeamCapabilities(auth)?.flags[flag] === false
}

export function getLoomCloudTeamCapabilities(
  auth: LoomProfileAuthStatus | null
): LoomCloudCapabilities | undefined {
  return auth?.state === 'connected' && auth.cloud
    ? getGoverningTeamCapabilities(auth.capabilities)
    : undefined
}

const requiredPluginRuleSchema = lazyZodSchema(() =>
  z.object({
    pluginKey: z.string().refine(isQualifiedPluginKey),
    catalog: z.union([z.enum(['official', 'community']), pluginMarketplaceGitSourceSchema]),
    version: z
      .string()
      .max(128)
      .refine((range) => range.trim().length > 0 && validRange(range) !== null)
  })
)
export type RequiredPluginRule = z.infer<typeof requiredPluginRuleSchema>

/**
 * Whether the client is below the team policy's minimumVersion and must take the
 * required update even when local automatic updates are Off or disableUpdates is set.
 */
export function teamRequiresMinimumUpdateFor(
  policy: Pick<LoomCloudTeamPolicy, 'minimumVersion'> | undefined,
  currentVersion: string | null
): boolean {
  return (
    policy?.minimumVersion !== undefined &&
    currentVersion !== null &&
    isValidAppVersion(currentVersion) &&
    compareAppVersions(currentVersion, policy.minimumVersion) < 0
  )
}

/**
 * Whether the team's disableUpdates veto applies to this client. Mirrors the main
 * process's isTeamUpdatesDisabled: a client below the policy's minimumVersion must
 * still be able to check for and take the required update.
 */
export function teamDisablesUpdatesFor(
  policy: Pick<LoomCloudTeamPolicy, 'disableUpdates' | 'minimumVersion'> | undefined,
  currentVersion: string | null
): boolean {
  if (policy?.disableUpdates !== true) {
    return false
  }
  return !teamRequiresMinimumUpdateFor(policy, currentVersion)
}

export const loomCloudTeamPolicySchema = lazyZodSchema(() =>
  z.object({
    orgIds: z.array(z.string().min(1)).min(1),
    reportingOrgIds: z.array(z.string().min(1)).optional(),
    internalCatalogs: z.array(pluginMarketplaceGitSourceSchema).optional(),
    internalCatalogAttribution: z
      .array(
        z.object({ catalog: pluginMarketplaceGitSourceSchema, teamNames: z.array(z.string()) })
      )
      .optional(),
    requiredPlugins: z.array(z.string().refine(isQualifiedPluginKey)).optional(),
    requiredPluginRules: z.array(requiredPluginRuleSchema).optional(),
    blockedPlugins: z.array(z.string().refine(isQualifiedPluginKey)).optional(),
    updateChannel: z.enum(['stable', 'rc']).optional(),
    updateDelayDays: z.number().int().min(0).max(90).optional(),
    minimumVersion: z.string().max(64).refine(isValidAppVersion).optional(),
    disableUpdates: z.boolean().optional(),
    forceUpdates: z.boolean().optional(),
    forceUpdateDelayDays: z.number().int().min(0).max(30).optional(),
    forceUsesMemberDelay: z.boolean().optional(),
    restartDeadlineHours: z.number().int().min(1).max(168).optional(),
    disableTelemetry: z.boolean().optional()
  })
)

export type LoomCloudTeamPolicy = z.infer<typeof loomCloudTeamPolicySchema>
