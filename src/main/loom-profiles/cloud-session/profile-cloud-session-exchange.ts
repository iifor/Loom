import type {
  LoomCloudCapabilities,
  LoomCloudOrgSummary,
  LoomProfileCloudSummary
} from '../../../shared/loom-profiles/loom-profiles'

export type LoomCloudSessionExchangeResponse = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  cloud: LoomProfileCloudSummary
  organizations?: LoomCloudOrgSummary[]
  capabilities: LoomCloudCapabilities
  /** From a refresh that sent this install's machine id, on an auth service that issues it. */
  wakeToken?: LoomCloudWakeToken
}

/** Opens the invite wake socket only; refused as any other token. */
export type LoomCloudWakeToken = { token: string; expiresAt: number }
