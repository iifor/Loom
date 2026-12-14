import type { LoomProfileAuthStatus } from '../../../shared/loom-profiles/loom-profiles'
import { evaluateManagedAuthGate } from '../../../shared/loom-profiles/loom-managed-auth-gate'
import type { ActiveLoomProfileState } from '../profile-index-store'
import { getManagedPolicyState } from '../managed-policy/managed-policy-state'
import { getLoomCloudAuthConfig, isLoomCloudDevAuthEnabled } from './profile-cloud-auth-config'
import { readCloudSession } from '../cloud-session/profile-cloud-session-owner'
import { sessionBelongsToProfile } from '../cloud-session/profile-cloud-session-identity'

function withManagedGate(status: LoomProfileAuthStatus): LoomProfileAuthStatus {
  const managedGate = evaluateManagedAuthGate(getManagedPolicyState(), status)
  return managedGate ? { ...status, managedGate } : status
}

export function getLoomProfileAuthStatusFromProfile(
  active: ActiveLoomProfileState,
  userDataPath: string
): LoomProfileAuthStatus {
  const configState = getLoomCloudAuthConfig()
  const devAuthEnabled = isLoomCloudDevAuthEnabled()
  const configured = configState.configured || devAuthEnabled
  const cloud = active.profile.cloud
  if (!cloud) {
    return withManagedGate({
      activeProfileId: active.profile.id,
      configured,
      state: configured ? 'local' : 'unconfigured',
      persistence: 'none',
      setupMessage: configured ? undefined : configState.setupMessage
    })
  }

  const session = readCloudSession(active.profile.id, userDataPath)
  if (!configured) {
    return withManagedGate({
      activeProfileId: active.profile.id,
      configured: false,
      state: 'unconfigured',
      persistence: session.status === 'found' ? session.persistence : 'none',
      cloud,
      credentialError:
        session.status === 'decrypt-failed' || session.status === 'unreadable'
          ? session.error
          : undefined,
      setupMessage: configState.setupMessage
    })
  }
  if (session.status === 'found' && !sessionBelongsToProfile(session.session, cloud)) {
    return withManagedGate({
      activeProfileId: active.profile.id,
      configured,
      state: 'reconnect-required',
      persistence: 'none',
      cloud,
      credentialError: 'The saved sign-in belongs to a different Loom account. Sign in again.'
    })
  }
  if (session.status === 'found') {
    return withManagedGate({
      activeProfileId: active.profile.id,
      configured,
      state: 'connected',
      persistence: session.persistence,
      cloud,
      organizations: session.session.organizations,
      capabilities: session.session.capabilities
    })
  }

  return withManagedGate({
    activeProfileId: active.profile.id,
    configured,
    state: 'reconnect-required',
    persistence: 'none',
    cloud,
    credentialError:
      session.status === 'decrypt-failed' || session.status === 'unreadable'
        ? session.error
        : undefined
  })
}
