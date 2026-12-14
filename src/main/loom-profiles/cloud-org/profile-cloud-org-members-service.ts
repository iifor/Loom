import type {
  LoomProfileOrgInviteRevokeArgs,
  LoomProfileOrgMemberChangeRoleArgs,
  LoomProfileOrgMemberInviteArgs,
  LoomProfileOrgMemberMutationResult,
  LoomProfileOrgMemberRemoveArgs,
  LoomProfileOrgMembersListResult
} from '../../../shared/loom-profiles/loom-profiles'
import type { ActiveLoomProfileState } from '../profile-index-store'
import { ensureActiveLoomProfile } from '../profile-index-store'
import type { LoomCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import {
  getLoomCloudAuthConfig,
  isLoomCloudDevAuthEnabled
} from '../cloud-auth/profile-cloud-auth-config'
import type { LoomCloudSession } from '../cloud-session/profile-cloud-session-store'
import { LoomCloudRequestError } from '../cloud-auth/profile-cloud-client'
import { runWithFreshLoomCloudSession } from '../cloud-session/profile-cloud-session-refresh'
import {
  changeLoomCloudOrgMemberRole,
  inviteLoomCloudOrgMember,
  listLoomCloudOrgMembers,
  removeLoomCloudOrgMember,
  revokeLoomCloudOrgInvite
} from './profile-cloud-org-members-client'
import {
  changeDevLoomCloudOrgMemberRole,
  inviteDevLoomCloudOrgMember,
  listDevLoomCloudOrgMembers,
  removeDevLoomCloudOrgMember,
  revokeDevLoomCloudOrgInvite
} from './profile-cloud-dev-org-members'

type OrgCallResult<T> =
  | { status: 'ok'; value: T }
  | { status: 'reconnect-required' }
  | { status: 'request-error'; error: LoomCloudRequestError }
  | { status: 'failed'; error: string }

// Only 401 should trigger session refresh; return business/permission failures as values.
async function runOrgMemberCall<T>(
  config: LoomCloudAuthConfig,
  active: ActiveLoomProfileState,
  userDataPath: string,
  call: (session: LoomCloudSession) => Promise<T>
): Promise<OrgCallResult<T>> {
  try {
    const operation = await runWithFreshLoomCloudSession(
      config,
      active,
      userDataPath,
      async (session) => {
        try {
          return { ok: true as const, value: await call(session) }
        } catch (error) {
          if (error instanceof LoomCloudRequestError && error.statusCode !== 401) {
            return { ok: false as const, error }
          }
          throw error
        }
      }
    )
    if (operation.status !== 'ok') {
      return { status: 'reconnect-required' }
    }
    const outcome = operation.value
    return outcome.ok
      ? { status: 'ok', value: outcome.value }
      : { status: 'request-error', error: outcome.error }
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : String(error) }
  }
}

function mapMutationRequestError(error: LoomCloudRequestError): LoomProfileOrgMemberMutationResult {
  switch (error.statusCode) {
    case 403:
      return { status: 'forbidden' }
    case 404:
      return { status: 'not-found' }
    case 409:
      return {
        status: 'conflict',
        reason: error.errorCode === 'already_member' ? 'already_member' : 'already_invited'
      }
    case 400:
      return {
        status: 'invalid',
        reason:
          error.errorCode === 'cannot_remove_self' ? 'cannot_remove_self' : 'cannot_change_own_role'
      }
    default:
      return { status: 'failed', error: error.message }
  }
}

function mapMutationResult(result: OrgCallResult<void>): LoomProfileOrgMemberMutationResult {
  switch (result.status) {
    case 'ok':
      return { status: 'ok' }
    case 'reconnect-required':
      return { status: 'reconnect-required' }
    case 'request-error':
      return mapMutationRequestError(result.error)
    case 'failed':
      return { status: 'failed', error: result.error }
  }
}

export async function listLoomProfileOrgMembers(
  userDataPath: string,
  orgId: string
): Promise<LoomProfileOrgMembersListResult> {
  const active = ensureActiveLoomProfile(userDataPath)
  if (isLoomCloudDevAuthEnabled()) {
    return { status: 'ok', roster: listDevLoomCloudOrgMembers(orgId) }
  }
  const configState = getLoomCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured' }
  }
  const result = await runOrgMemberCall(configState.config, active, userDataPath, (session) =>
    listLoomCloudOrgMembers(configState.config, session, orgId)
  )
  switch (result.status) {
    case 'ok':
      return { status: 'ok', roster: result.value }
    case 'reconnect-required':
      return { status: 'reconnect-required' }
    case 'request-error':
      return { status: 'failed', error: result.error.message }
    case 'failed':
      return { status: 'failed', error: result.error }
  }
}

export async function inviteLoomProfileOrgMember(
  userDataPath: string,
  args: LoomProfileOrgMemberInviteArgs
): Promise<LoomProfileOrgMemberMutationResult> {
  const active = ensureActiveLoomProfile(userDataPath)
  if (isLoomCloudDevAuthEnabled()) {
    return inviteDevLoomCloudOrgMember(args)
  }
  const configState = getLoomCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured' }
  }
  return mapMutationResult(
    await runOrgMemberCall(configState.config, active, userDataPath, (session) =>
      inviteLoomCloudOrgMember(configState.config, session, args)
    )
  )
}

export async function revokeLoomProfileOrgInvite(
  userDataPath: string,
  args: LoomProfileOrgInviteRevokeArgs
): Promise<LoomProfileOrgMemberMutationResult> {
  const active = ensureActiveLoomProfile(userDataPath)
  if (isLoomCloudDevAuthEnabled()) {
    return revokeDevLoomCloudOrgInvite(args)
  }
  const configState = getLoomCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured' }
  }
  return mapMutationResult(
    await runOrgMemberCall(configState.config, active, userDataPath, (session) =>
      revokeLoomCloudOrgInvite(configState.config, session, args)
    )
  )
}

export async function changeLoomProfileOrgMemberRole(
  userDataPath: string,
  args: LoomProfileOrgMemberChangeRoleArgs
): Promise<LoomProfileOrgMemberMutationResult> {
  const active = ensureActiveLoomProfile(userDataPath)
  if (isLoomCloudDevAuthEnabled()) {
    return changeDevLoomCloudOrgMemberRole(args)
  }
  const configState = getLoomCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured' }
  }
  return mapMutationResult(
    await runOrgMemberCall(configState.config, active, userDataPath, (session) =>
      changeLoomCloudOrgMemberRole(configState.config, session, args)
    )
  )
}

export async function removeLoomProfileOrgMember(
  userDataPath: string,
  args: LoomProfileOrgMemberRemoveArgs
): Promise<LoomProfileOrgMemberMutationResult> {
  const active = ensureActiveLoomProfile(userDataPath)
  if (isLoomCloudDevAuthEnabled()) {
    return removeDevLoomCloudOrgMember(args)
  }
  const configState = getLoomCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured' }
  }
  return mapMutationResult(
    await runOrgMemberCall(configState.config, active, userDataPath, (session) =>
      removeLoomCloudOrgMember(configState.config, session, args)
    )
  )
}
