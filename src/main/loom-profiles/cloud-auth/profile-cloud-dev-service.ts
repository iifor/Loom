import type {
  CreateCloudLinkedLoomProfileArgs,
  LoomProfileListState
} from '../../../shared/loom-profiles/loom-profiles'
import type { ActiveLoomProfileState } from '../profile-index-store'
import { createCloudLinkedLoomProfileRecord, linkLoomProfileToCloud } from './profile-cloud-index'
import { readCloudSession, signInCloudSession } from '../cloud-session/profile-cloud-session-owner'
import { createDevLoomCloudSession } from './profile-cloud-dev-auth'

type DevCreateProfileResult =
  | {
      status: 'created'
      list: ReturnType<typeof createCloudLinkedLoomProfileRecord>
    }
  | { status: 'reconnect-required' }

type DevMutationResult =
  | {
      status: 'updated'
      list: LoomProfileListState
    }
  | { status: 'reconnect-required' }

export function connectDevLoomCloudProfile(
  active: ActiveLoomProfileState,
  userDataPath: string
): LoomProfileListState {
  const session = createDevLoomCloudSession({ localProfileId: active.profile.id })
  signInCloudSession(active.profile.id, userDataPath, session)
  return linkLoomProfileToCloud(active.profile.id, session.cloud, userDataPath)
}

export function createDevCloudLinkedLoomProfile(
  active: ActiveLoomProfileState,
  userDataPath: string,
  args: CreateCloudLinkedLoomProfileArgs
): DevCreateProfileResult {
  if (readCloudSession(active.profile.id, userDataPath).status !== 'found') {
    return { status: 'reconnect-required' }
  }
  const session = createDevLoomCloudSession({ orgId: args.orgId })
  const list = createCloudLinkedLoomProfileRecord(session.cloud, { name: args.name }, userDataPath)
  signInCloudSession(list.profile.id, userDataPath, session)
  return { status: 'created', list }
}

export function refreshDevLoomCloudProfile(
  active: ActiveLoomProfileState,
  userDataPath: string
): DevMutationResult {
  if (
    !active.profile.cloud ||
    readCloudSession(active.profile.id, userDataPath).status !== 'found'
  ) {
    return { status: 'reconnect-required' }
  }
  const session = createDevLoomCloudSession({
    localProfileId: active.profile.id,
    cloudProfileId: active.profile.cloud.cloudProfileId,
    orgId: active.profile.cloud.activeOrgId
  })
  signInCloudSession(active.profile.id, userDataPath, session)
  return {
    status: 'updated',
    list: linkLoomProfileToCloud(active.profile.id, session.cloud, userDataPath)
  }
}

export function selectDevLoomCloudOrg(
  active: ActiveLoomProfileState,
  userDataPath: string,
  orgId: string
): DevMutationResult {
  if (
    !active.profile.cloud ||
    readCloudSession(active.profile.id, userDataPath).status !== 'found'
  ) {
    return { status: 'reconnect-required' }
  }
  const session = createDevLoomCloudSession({
    localProfileId: active.profile.id,
    cloudProfileId: active.profile.cloud.cloudProfileId,
    orgId
  })
  signInCloudSession(active.profile.id, userDataPath, session)
  return {
    status: 'updated',
    list: linkLoomProfileToCloud(active.profile.id, session.cloud, userDataPath)
  }
}
