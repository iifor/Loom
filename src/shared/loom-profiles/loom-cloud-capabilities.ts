import type { LoomCloudTeamPolicy } from './loom-cloud-team-policy'

export type LoomCloudCapabilityFlags = Record<string, boolean>

export type LoomCloudCapabilities = {
  flags: LoomCloudCapabilityFlags
  refreshedAt: number
  teamPolicy?: LoomCloudTeamPolicy
  /** The web console's https origin, as auth advertises it (its ticket URLs land there). */
  consoleOrigin?: string
}

/**
 * The Relay one-link rollout, resolved per account by Loom Cloud (permille plus an account
 * allowlist on the server); absent means off.
 */
export const LOOM_CLOUD_RELAY_ONE_LINK_FLAG = 'relay.oneLink'

/** Sharing agents with teammates, resolved per account by Loom Cloud; absent means off. */
export const LOOM_CLOUD_TEAM_SHARING_FLAG = 'bots.teamSharing'

/** Feishu/Lark connector rollout, resolved per account by Loom Cloud allowlist; absent means off. */
export const LOOM_CLOUD_LARK_CONNECTOR_FLAG = 'bots.larkConnector'
