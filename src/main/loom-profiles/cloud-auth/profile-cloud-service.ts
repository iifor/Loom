import type {
  ConnectCurrentLoomProfileResult,
  CreateCloudLinkedLoomProfileArgs,
  CreateCloudLinkedLoomProfileResult,
  LoomProfileAuthStatus,
  SelectLoomProfileOrgResult,
  SignOutCurrentLoomProfileResult
} from '../../../shared/loom-profiles/loom-profiles'
import { ensureActiveLoomProfile } from '../profile-index-store'
import { getLoomCloudAuthConfig, isLoomCloudDevAuthEnabled } from './profile-cloud-auth-config'
import {
  invalidateCloudSessionChanges,
  readCloudSession,
  signInCloudSession,
  signOutCloudSession
} from '../cloud-session/profile-cloud-session-owner'
import {
  createLoomCloudProfile,
  exchangeLoomCloudAuthCode,
  revokeLoomCloudSession
} from './profile-cloud-client'
import { beginLoomCloudPkceFlow, type LoomCloudBrowserReturn } from './profile-cloud-pkce'
import { loomCloudCallbackOutcomeOf } from './profile-cloud-callback-page'
import {
  createCloudLinkedLoomProfileRecord,
  unlinkLoomProfileFromCloud
} from './profile-cloud-index'
import { runWithFreshLoomCloudSession } from '../cloud-session/profile-cloud-session-refresh'
import {
  connectDevLoomCloudProfile,
  createDevCloudLinkedLoomProfile,
  selectDevLoomCloudOrg
} from './profile-cloud-dev-service'
import { getLoomProfileAuthStatusFromProfile } from './profile-cloud-auth-status'
import { selectCloudOrg } from '../cloud-org/profile-cloud-org-selection'
import {
  endLoomCloudSignInProgress,
  setLoomCloudSignInLink,
  startLoomCloudSignInProgress
} from './profile-cloud-sign-in-progress'
import { clearRelayRegionPreferenceCache } from '../../runtime/mobile-cloud-relay/region-selection/relay-region-preference'

import './profile-cloud-capability-refresh'
import {
  commitExchangedCloudSession,
  type CloudSessionCommitGuards
} from '../cloud-session/profile-cloud-session-commit'
import * as connectAttempts from './profile-cloud-connect-attempts'
import { loadOrCreateHostInstallationId } from '../../runtime/hosts/platform-probe/host-descriptor'

function invalidateOutstandingCloudConnectAttempts(): number {
  const epoch = connectAttempts.supersedeCloudConnectAttempts()
  endLoomCloudSignInProgress()
  return epoch
}

export function getCurrentLoomProfileAuthStatus(userDataPath: string): LoomProfileAuthStatus {
  return getLoomProfileAuthStatusFromProfile(ensureActiveLoomProfile(userDataPath), userDataPath)
}

export async function connectCurrentLoomProfile(
  userDataPath: string,
  openBrowser: (url: string) => Promise<void>,
  mayCommit?: CloudSessionCommitGuards['mayCommit']
): Promise<ConnectCurrentLoomProfileResult> {
  const active = ensureActiveLoomProfile(userDataPath)
  if (isLoomCloudDevAuthEnabled()) {
    const list = connectDevLoomCloudProfile(active, userDataPath)
    return {
      status: 'connected',
      auth: getCurrentLoomProfileAuthStatus(userDataPath),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles
    }
  }

  const configState = getLoomCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getLoomProfileAuthStatusFromProfile(active, userDataPath)
    }
  }

  const attempt = connectAttempts.beginCloudConnectAttempt()
  const browserWait = new AbortController()
  startLoomCloudSignInProgress(attempt, () => browserWait.abort())
  let respondToBrowser: LoomCloudBrowserReturn['respond'] | undefined
  const finish = (result: ConnectCurrentLoomProfileResult): ConnectCurrentLoomProfileResult => {
    respondToBrowser?.(loomCloudCallbackOutcomeOf(result))
    return result
  }
  try {
    const code = await beginLoomCloudPkceFlow(configState.config, active.profile.id, {
      openBrowser,
      signal: browserWait.signal,
      onAuthorizeUrl: (link) => setLoomCloudSignInLink(attempt, link)
    })
    respondToBrowser = code.respond
    // The browser came back, so its link is spent.
    setLoomCloudSignInLink(attempt, null)
    if (connectAttempts.isCloudConnectAttemptSuperseded(attempt)) {
      return finish({ status: 'cancelled', auth: getCurrentLoomProfileAuthStatus(userDataPath) })
    }
    const exchange = await exchangeLoomCloudAuthCode(configState.config, {
      ...code,
      localProfileId: active.profile.id,
      // Created if missing: a first sign-in may come before anything else wrote it.
      machineId: await loadOrCreateHostInstallationId(userDataPath).catch(() => null)
    })
    const outcome = await commitExchangedCloudSession({
      config: configState.config,
      profileId: active.profile.id,
      userDataPath,
      attempt,
      exchange,
      guards: { mayCommit }
    })
    if (outcome.status === 'cancelled') {
      return finish({ status: 'cancelled', auth: getCurrentLoomProfileAuthStatus(userDataPath) })
    }
    if (outcome.status === 'refused') {
      return finish({
        status: 'failed',
        auth: getCurrentLoomProfileAuthStatus(userDataPath),
        error: outcome.error
      })
    }
    return finish({
      status: 'connected',
      auth: getCurrentLoomProfileAuthStatus(userDataPath),
      activeProfileId: outcome.list.activeProfileId,
      profiles: outcome.list.profiles
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (
      message === 'loom_cloud_auth_timeout' &&
      connectAttempts.isNewestCloudConnectAttempt(attempt)
    ) {
      return finish({ status: 'timed-out', auth: getCurrentLoomProfileAuthStatus(userDataPath) })
    }
    if (
      message === 'loom_cloud_auth_timeout' ||
      message === 'loom_cloud_auth_denied' ||
      message === 'loom_cloud_auth_cancelled'
    ) {
      return finish({ status: 'cancelled', auth: getCurrentLoomProfileAuthStatus(userDataPath) })
    }
    return finish({
      status: 'failed',
      auth: getCurrentLoomProfileAuthStatus(userDataPath),
      error: message
    })
  } finally {
    endLoomCloudSignInProgress(attempt)
  }
}

export async function signOutCurrentLoomProfile(
  userDataPath: string
): Promise<SignOutCurrentLoomProfileResult> {
  // Pending browser sign-ins must not relink after explicit sign-out.
  const signOutEpoch = invalidateOutstandingCloudConnectAttempts()
  const active = ensureActiveLoomProfile(userDataPath)
  const configState = getLoomCloudAuthConfig()
  const session = readCloudSession(active.profile.id, userDataPath)
  // Fence before network I/O so in-flight refreshes cannot save after sign-out.
  invalidateCloudSessionChanges(active.profile.id, userDataPath)
  if (!isLoomCloudDevAuthEnabled() && configState.configured && session.status === 'found') {
    await revokeLoomCloudSession(configState.config, session.session).catch(() => undefined)
  }
  if (connectAttempts.cloudConnectLinkEpoch() > signOutEpoch) {
    const current = ensureActiveLoomProfile(userDataPath)
    return {
      status: 'signed-out',
      auth: getCurrentLoomProfileAuthStatus(userDataPath),
      activeProfileId: current.index.activeProfileId,
      profiles: current.index.profiles
    }
  }
  signOutCloudSession(active.profile.id, userDataPath)
  const list = unlinkLoomProfileFromCloud(active.profile.id, userDataPath)
  try {
    clearRelayRegionPreferenceCache(userDataPath)
  } catch {
    // A leftover latency cache must not fail the sign-out itself.
  }
  return {
    status: 'signed-out',
    auth: getCurrentLoomProfileAuthStatus(userDataPath),
    activeProfileId: list.activeProfileId,
    profiles: list.profiles
  }
}

export async function createCloudLinkedLoomProfile(
  userDataPath: string,
  args: CreateCloudLinkedLoomProfileArgs
): Promise<CreateCloudLinkedLoomProfileResult> {
  const active = ensureActiveLoomProfile(userDataPath)
  if (isLoomCloudDevAuthEnabled()) {
    const result = createDevCloudLinkedLoomProfile(active, userDataPath, args)
    if (result.status !== 'created') {
      return {
        status: 'reconnect-required',
        auth: getLoomProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    return {
      status: 'created',
      auth: getCurrentLoomProfileAuthStatus(userDataPath),
      activeProfileId: result.list.activeProfileId,
      profiles: result.list.profiles,
      profile: result.list.profile
    }
  }

  const configState = getLoomCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getLoomProfileAuthStatusFromProfile(active, userDataPath)
    }
  }
  try {
    const operation = await runWithFreshLoomCloudSession(
      configState.config,
      active,
      userDataPath,
      (session) => createLoomCloudProfile(configState.config, session, args)
    )
    if (operation.status !== 'ok') {
      return {
        status: 'reconnect-required',
        auth: getLoomProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    const created = operation.value
    const list = createCloudLinkedLoomProfileRecord(
      created.cloud,
      { name: args.name },
      userDataPath
    )
    signInCloudSession(list.profile.id, userDataPath, created)
    return {
      status: 'created',
      auth: getCurrentLoomProfileAuthStatus(userDataPath),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles,
      profile: list.profile
    }
  } catch (error) {
    return {
      status: 'failed',
      auth: getCurrentLoomProfileAuthStatus(userDataPath),
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

export async function selectCurrentLoomProfileOrg(
  userDataPath: string,
  orgId: string
): Promise<SelectLoomProfileOrgResult> {
  const active = ensureActiveLoomProfile(userDataPath)
  if (isLoomCloudDevAuthEnabled()) {
    const result = selectDevLoomCloudOrg(active, userDataPath, orgId)
    if (result.status !== 'updated') {
      return {
        status: 'reconnect-required',
        auth: getLoomProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    return {
      status: 'selected',
      auth: getCurrentLoomProfileAuthStatus(userDataPath),
      activeProfileId: result.list.activeProfileId,
      profiles: result.list.profiles
    }
  }

  const configState = getLoomCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getLoomProfileAuthStatusFromProfile(active, userDataPath)
    }
  }
  try {
    const list = await selectCloudOrg({
      config: configState.config,
      active,
      userDataPath,
      orgId
    })
    if (!list) {
      return {
        status: 'reconnect-required',
        auth: getLoomProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    return {
      status: 'selected',
      auth: getCurrentLoomProfileAuthStatus(userDataPath),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles
    }
  } catch (error) {
    return {
      status: 'failed',
      auth: getCurrentLoomProfileAuthStatus(userDataPath),
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
