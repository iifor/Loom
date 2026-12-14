import type { ConnectCurrentLoomProfileResult } from '../../../shared/loom-profiles/loom-profiles'
import type { LoomCloudAuthConfig } from './profile-cloud-auth-config'
import { exchangeLoomCloudAuthCode } from './profile-cloud-client'
import { beginCloudConnectAttempt } from './profile-cloud-connect-attempts'
import type { LoomCloudAuthorizationCode } from './profile-cloud-pkce'
import { getCurrentLoomProfileAuthStatus } from './profile-cloud-service'
import {
  commitExchangedCloudSession,
  type CloudSessionCommitGuards
} from '../cloud-session/profile-cloud-session-commit'
import { ensureActiveLoomProfile } from '../profile-index-store'
import { loadOrCreateHostInstallationId } from '../../runtime/hosts/platform-probe/host-descriptor'

/** Redeems a code whose browser leg ran on another device; the verifier never left this host. */
export async function signInCurrentLoomProfileWithCode(
  userDataPath: string,
  config: LoomCloudAuthConfig,
  code: LoomCloudAuthorizationCode,
  guards: CloudSessionCommitGuards = {}
): Promise<ConnectCurrentLoomProfileResult> {
  const active = ensureActiveLoomProfile(userDataPath)
  const attempt = beginCloudConnectAttempt()
  const auth = () => getCurrentLoomProfileAuthStatus(userDataPath)
  let exchange: Awaited<ReturnType<typeof exchangeLoomCloudAuthCode>>
  try {
    exchange = await exchangeLoomCloudAuthCode(config, {
      ...code,
      localProfileId: active.profile.id,
      // Created if missing: a first sign-in may come before anything else wrote it.
      machineId: await loadOrCreateHostInstallationId(userDataPath).catch(() => null)
    })
  } catch (error) {
    return {
      status: 'failed',
      auth: auth(),
      error: error instanceof Error ? error.message : String(error)
    }
  }
  const outcome = await commitExchangedCloudSession({
    config,
    profileId: active.profile.id,
    userDataPath,
    attempt,
    exchange,
    guards
  })
  if (outcome.status === 'cancelled') {
    return { status: 'cancelled', auth: auth() }
  }
  if (outcome.status === 'refused') {
    return { status: 'failed', auth: auth(), error: outcome.error }
  }
  return {
    status: 'connected',
    auth: auth(),
    activeProfileId: outcome.list.activeProfileId,
    profiles: outcome.list.profiles
  }
}
