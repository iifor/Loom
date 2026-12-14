import {
  cleanCloudServiceUrl as cleanUrl,
  cleanCloudServiceOrigin as cleanOrigin
} from '../../../shared/network/cloud-service-url'
import { resolvePushGatewayOrigin } from '../../runtime/push/push-gateway-origin'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { isDeviceManaged } from '../managed-policy/managed-policy-state'

export type LoomCloudAuthConfig = {
  apiBaseUrl: string
  authorizeEndpoint: string
  sessionEndpoint: string
  refreshEndpoint: string
  capabilitiesEndpoint: string
  profileEndpoint: string
  orgEndpoint: string
  logoutEndpoint: string
  relayTokenEndpoint: string
  connectorTokenEndpoint: string
  relayDirectorUrl: string
  clientId: string
  scope: string
}

let cloudSignInRetired = false

export function isLoomCloudSignInRetired(): boolean {
  return cloudSignInRetired
}

export function retireLoomCloudSignIn(): void {
  cloudSignInRetired = true
}

const DEFAULT_SCOPE = 'openid profile email offline_access'
const PRODUCTION_API_BASE_URL = 'https://login.onorca.dev'
const PRODUCTION_CLIENT_ID = 'loom-desktop'
const PRODUCTION_RELAY_DIRECTOR_URL = 'https://relay.onorca.dev'

// Packaged main omits NODE_ENV; use packaged status to gate development auth overrides.
// No installed environment (a bare Node import) reads as unpackaged, as Electron's absent `app` did.
export function isPackagedLoomBuild(): boolean {
  return hasAppEnvironment() && getAppEnvironment().isPackaged()
}

function endpoint(baseUrl: string, path: string): string {
  return new URL(path, `${baseUrl}/`).toString()
}

export function getLoomCloudAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedLoomBuild(),
  managed: boolean = isDeviceManaged()
): { configured: true; config: LoomCloudAuthConfig } | { configured: false; setupMessage: string } {
  if (cloudSignInRetired) {
    return { configured: false, setupMessage: 'Loom Cloud accounts are unavailable.' }
  }
  // Packaged managed builds pin first-party endpoints so local env vars cannot spoof loom-cloud.
  const effectiveEnv: NodeJS.ProcessEnv = packaged && managed ? {} : env
  // Plain HTTP token endpoints are development-only.
  const allowLoopbackHttp = !packaged
  const cleanEndpointUrl = (value: string | undefined): string | null =>
    cleanUrl(value, allowLoopbackHttp)
  const configuredApiBaseUrl = effectiveEnv.LOOM_CLOUD_API_URL?.trim()
  // Packaged builds need defaults; first-party endpoints and public client IDs are not secrets.
  const apiBaseUrl = configuredApiBaseUrl
    ? cleanEndpointUrl(configuredApiBaseUrl)
    : packaged
      ? PRODUCTION_API_BASE_URL
      : null
  const clientId =
    effectiveEnv.LOOM_CLOUD_CLIENT_ID?.trim() || (packaged ? PRODUCTION_CLIENT_ID : undefined)
  if (!apiBaseUrl || !clientId) {
    return {
      configured: false,
      setupMessage: 'Loom Cloud sign-in is not configured for this build.'
    }
  }

  const authBaseUrl = cleanEndpointUrl(effectiveEnv.LOOM_CLOUD_AUTH_URL) ?? apiBaseUrl
  return {
    configured: true,
    config: {
      apiBaseUrl,
      authorizeEndpoint:
        cleanEndpointUrl(effectiveEnv.LOOM_CLOUD_AUTHORIZE_URL) ??
        endpoint(authBaseUrl, '/v1/desktop/auth/authorize'),
      sessionEndpoint:
        cleanEndpointUrl(effectiveEnv.LOOM_CLOUD_SESSION_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/session'),
      refreshEndpoint:
        cleanEndpointUrl(effectiveEnv.LOOM_CLOUD_REFRESH_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/refresh'),
      capabilitiesEndpoint:
        cleanEndpointUrl(effectiveEnv.LOOM_CLOUD_CAPABILITIES_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/capabilities'),
      profileEndpoint:
        cleanEndpointUrl(effectiveEnv.LOOM_CLOUD_PROFILE_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/profile'),
      orgEndpoint:
        cleanEndpointUrl(effectiveEnv.LOOM_CLOUD_ORG_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/org'),
      logoutEndpoint:
        cleanEndpointUrl(effectiveEnv.LOOM_CLOUD_LOGOUT_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/logout'),
      relayTokenEndpoint:
        cleanEndpointUrl(effectiveEnv.LOOM_CLOUD_RELAY_TOKEN_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/relay-token'),
      connectorTokenEndpoint:
        cleanEndpointUrl(effectiveEnv.LOOM_CLOUD_CONNECTOR_TOKEN_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/connector-token'),
      relayDirectorUrl:
        cleanOrigin(effectiveEnv.LOOM_RELAY_URL, allowLoopbackHttp) ??
        PRODUCTION_RELAY_DIRECTOR_URL,
      clientId,
      scope: effectiveEnv.LOOM_CLOUD_AUTH_SCOPE?.trim() || DEFAULT_SCOPE
    }
  }
}

/** Host-key authentication keeps phone push available without a signed-in account. */
export function getLoomPushGatewayUrl(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedLoomBuild()
): string {
  return resolvePushGatewayOrigin(env, packaged)
}

export function allowsPlaintextLoomCloudSession(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedLoomBuild()
): boolean {
  return (
    env.LOOM_CLOUD_ALLOW_PLAINTEXT_SESSION === '1' && env.NODE_ENV !== 'production' && !packaged
  )
}

export function isLoomCloudDevAuthEnabled(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedLoomBuild()
): boolean {
  return env.LOOM_CLOUD_DEV_AUTH === '1' && env.NODE_ENV !== 'production' && !packaged
}
