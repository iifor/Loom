import { mainSessionFetch } from '../../network/main-session-fetch'
import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import { collectAuthorizedDesktopReport } from './desktop-client-report'
import type {
  LoomCloudCapabilities,
  LoomCloudOrgSummary,
  LoomProfileCloudSummary
} from '../../../shared/loom-profiles/loom-profiles'
import {
  LOOM_CLOUD_TEAM_SETTINGS,
  loomCloudTeamPolicySchema
} from '../../../shared/loom-profiles/loom-cloud-team-policy'
import type { LoomCloudAuthConfig } from './profile-cloud-auth-config'
import type { LoomCloudAuthorizationCode } from './profile-cloud-pkce'
import type { LoomCloudSession } from '../cloud-session/profile-cloud-session-store'
import type { LoomCloudSessionExchangeResponse } from '../cloud-session/profile-cloud-session-exchange'
import { readWakeToken, wakeTokenRequest } from './profile-cloud-refresh-wake-token'
import { cancelUnreadResponseBody } from '../../lib/unread-response-body'

type ExchangeCodeArgs = LoomCloudAuthorizationCode & {
  localProfileId: string
  /** Asks for a wake token beside the session (the invite wake). */
  machineId?: string | null
}

type CreateCloudProfileArgs = {
  orgId?: string
  name?: string
}

type SelectOrgResponse = {
  cloud: LoomProfileCloudSummary
  organizations?: LoomCloudOrgSummary[]
  capabilities: LoomCloudCapabilities
}

type CapabilityRefreshResponse = {
  cloud?: LoomProfileCloudSummary
  organizations?: LoomCloudOrgSummary[]
  capabilities: LoomCloudCapabilities
}

export class LoomCloudRequestError extends Error {
  // Preserve the server error discriminator so callers can distinguish business 4xx outcomes.
  constructor(
    public readonly statusCode: number,
    public readonly errorCode?: string
  ) {
    super(`loom_cloud_request_failed_${statusCode}`)
    this.name = 'LoomCloudRequestError'
  }
}

function assertString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new Error(`invalid_loom_cloud_${field}`)
  }
  const trimmed = value.trim()
  if (!trimmed) {
    throw new Error(`invalid_loom_cloud_${field}`)
  }
  return trimmed
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  return trimmed || undefined
}

function assertNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`invalid_loom_cloud_${field}`)
  }
  return value
}

function normalizeCapabilities(value: unknown): LoomCloudCapabilities {
  if (!value || typeof value !== 'object') {
    return { flags: {}, refreshedAt: Date.now() }
  }
  const record = value as Record<string, unknown>
  const rawFlags = record.flags
  const flags: Record<string, boolean> = {}
  if (rawFlags && typeof rawFlags === 'object' && !Array.isArray(rawFlags)) {
    for (const [key, flag] of Object.entries(rawFlags)) {
      if (typeof flag === 'boolean') {
        flags[key] = flag
      }
    }
  }
  const consoleOrigin =
    typeof record.consoleOrigin === 'string'
      ? cleanCloudServiceOrigin(record.consoleOrigin, false)
      : null
  const teamPolicy =
    flags[LOOM_CLOUD_TEAM_SETTINGS] === true
      ? loomCloudTeamPolicySchema.safeParse(record.teamPolicy)
      : undefined
  return {
    flags,
    refreshedAt:
      typeof record.refreshedAt === 'number' && Number.isFinite(record.refreshedAt)
        ? record.refreshedAt
        : Date.now(),
    ...(consoleOrigin ? { consoleOrigin } : {}),
    ...(teamPolicy?.success ? { teamPolicy: teamPolicy.data } : {})
  }
}

function normalizeOrganizations(value: unknown): LoomCloudOrgSummary[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  const organizations: LoomCloudOrgSummary[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const record = item as Record<string, unknown>
    if (typeof record.orgId !== 'string' || typeof record.name !== 'string') {
      continue
    }
    const orgId = record.orgId.trim()
    const name = record.name.trim()
    if (!orgId || !name) {
      continue
    }
    organizations.push({
      orgId,
      name,
      role: typeof record.role === 'string' && record.role.trim() ? record.role.trim() : undefined
    })
  }
  return organizations
}

function normalizeCloudSummary(value: unknown): LoomProfileCloudSummary {
  if (!value || typeof value !== 'object') {
    throw new Error('invalid_loom_cloud_profile')
  }
  const record = value as Record<string, unknown>
  return {
    cloudProfileId: assertString(record.cloudProfileId, 'profile_id'),
    userId: assertString(record.userId, 'user_id'),
    email: assertString(record.email, 'email'),
    displayName: optionalString(record.displayName),
    activeOrgId: optionalString(record.activeOrgId),
    activeOrgName: optionalString(record.activeOrgName),
    linkedAt:
      typeof record.linkedAt === 'number' && Number.isFinite(record.linkedAt)
        ? record.linkedAt
        : Date.now()
  }
}

function normalizeSessionResponse(value: unknown): LoomCloudSessionExchangeResponse {
  if (!value || typeof value !== 'object') {
    throw new Error('invalid_loom_cloud_session')
  }
  const record = value as Record<string, unknown>
  const wakeToken = readWakeToken(record.wakeToken)
  return {
    ...(wakeToken ? { wakeToken } : {}),
    accessToken: assertString(record.accessToken, 'access_token'),
    refreshToken: assertString(record.refreshToken, 'refresh_token'),
    expiresAt: assertNumber(record.expiresAt, 'expires_at'),
    cloud: normalizeCloudSummary(record.cloud),
    organizations: normalizeOrganizations(record.organizations),
    capabilities: normalizeCapabilities(record.capabilities)
  }
}

const CLOUD_REQUEST_TIMEOUT_MS = 30_000

// Two attempts plus the replay delay must settle inside the server's 60s rotation grace.
const CLOUD_REFRESH_TIMEOUT_MS = 20_000

type PostJsonOptions = {
  accessToken?: string
  timeoutMs?: number
  reportHeaders?: Record<string, string>
}

// Without an explicit rejection, a rotating credential may already be spent.
export function isAmbiguousCloudRequestFailure(error: unknown): boolean {
  return !(error instanceof LoomCloudRequestError)
}

// Proxies, CDNs and gateways answer with HTML; only the auth server's JSON carries a verdict.
async function readCloudErrorCode(response: Response): Promise<string | undefined> {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    await cancelUnreadResponseBody(response)
    return undefined
  }
  try {
    const body: unknown = await response.json()
    return body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : undefined
  } catch {
    return undefined
  }
}

async function postJson<T>(url: string, body: unknown, options?: PostJsonOptions): Promise<T> {
  const response = await mainSessionFetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(options?.accessToken ? { authorization: `Bearer ${options.accessToken}` } : {}),
      ...options?.reportHeaders
    },
    body: JSON.stringify(body),
    // Redirects could leak rotating credentials; timeout bounds renderer IPC waits.
    redirect: 'error',
    signal: AbortSignal.timeout(options?.timeoutMs ?? CLOUD_REQUEST_TIMEOUT_MS)
  })
  if (!response.ok) {
    throw new LoomCloudRequestError(response.status, await readCloudErrorCode(response))
  }
  return (await response.json()) as T
}

export async function exchangeLoomCloudAuthCode(
  config: LoomCloudAuthConfig,
  args: ExchangeCodeArgs
): Promise<LoomCloudSessionExchangeResponse> {
  return normalizeSessionResponse(
    await postJson(config.sessionEndpoint, {
      code: args.code,
      codeVerifier: args.codeVerifier,
      nonce: args.nonce,
      redirectUri: args.redirectUri,
      state: args.state,
      localProfileId: args.localProfileId,
      ...wakeTokenRequest(args.machineId)
    })
  )
}

export async function refreshLoomCloudCapabilities(
  config: LoomCloudAuthConfig,
  session: LoomCloudSession
): Promise<CapabilityRefreshResponse> {
  const response = await postJson<{
    cloud?: unknown
    organizations?: unknown
    capabilities: unknown
  }>(config.capabilitiesEndpoint, {}, { accessToken: session.accessToken })
  return {
    cloud: response.cloud === undefined ? undefined : normalizeCloudSummary(response.cloud),
    organizations: normalizeOrganizations(response.organizations),
    capabilities: normalizeCapabilities(response.capabilities)
  }
}

export async function uploadDesktopReportAfterCapabilityRefresh(
  config: LoomCloudAuthConfig,
  session: LoomCloudSession,
  capabilities: LoomCloudCapabilities
): Promise<void> {
  const reportHeaders = collectAuthorizedDesktopReport(capabilities, session.identity)
  if (reportHeaders) {
    await postJson(
      config.capabilitiesEndpoint,
      {},
      { accessToken: session.accessToken, reportHeaders }
    )
  }
}

/** `machineId` asks for a wake token beside the session (the invite wake). */
export async function refreshLoomCloudSession(
  config: LoomCloudAuthConfig,
  session: LoomCloudSession,
  machineId?: string | null
): Promise<LoomCloudSessionExchangeResponse> {
  return normalizeSessionResponse(
    await postJson(
      config.refreshEndpoint,
      { refreshToken: session.refreshToken, ...wakeTokenRequest(machineId) },
      { timeoutMs: CLOUD_REFRESH_TIMEOUT_MS }
    )
  )
}

export async function createLoomCloudProfile(
  config: LoomCloudAuthConfig,
  session: LoomCloudSession,
  args: CreateCloudProfileArgs
): Promise<LoomCloudSessionExchangeResponse> {
  return normalizeSessionResponse(
    await postJson(
      config.profileEndpoint,
      // The refresh token proves the long-lived sign-in, not just a short-lived access token.
      { orgId: args.orgId, name: args.name, refreshToken: session.refreshToken },
      { accessToken: session.accessToken }
    )
  )
}

export async function selectLoomCloudOrg(
  config: LoomCloudAuthConfig,
  session: LoomCloudSession,
  orgId: string
): Promise<SelectOrgResponse> {
  const response = await postJson<{
    cloud: unknown
    organizations?: unknown
    capabilities: unknown
  }>(config.orgEndpoint, { orgId }, { accessToken: session.accessToken })
  return {
    cloud: normalizeCloudSummary(response.cloud),
    organizations: normalizeOrganizations(response.organizations),
    capabilities: normalizeCapabilities(response.capabilities)
  }
}

export async function revokeLoomCloudSession(
  config: LoomCloudAuthConfig,
  session: LoomCloudSession
): Promise<void> {
  await postJson(
    config.logoutEndpoint,
    { refreshToken: session.refreshToken },
    { accessToken: session.accessToken }
  )
}
