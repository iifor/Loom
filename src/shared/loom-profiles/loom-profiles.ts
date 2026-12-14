import './constants'
import { LOOM_BROWSER_PARTITION } from '../browser/browser-session-partition'
import type { ExecutionHostId } from '../execution-host/execution-host'
import type { LoomCloudCapabilities } from './loom-cloud-capabilities'
import type { LoomManagedAuthGateState } from './loom-managed-policy'

export const LOOM_PROFILE_INDEX_SCHEMA_VERSION = 1
export const DEFAULT_LOCAL_LOOM_PROFILE_ID = 'local-default'
export const DEFAULT_LOCAL_LOOM_PROFILE_NAME = 'Personal'
/** Main -> renderer push when the stored auth status changed without the renderer asking. */
export const LOOM_PROFILE_AUTH_STATUS_CHANGED_CHANNEL = 'loomProfiles:authStatusChanged'
export const LOOM_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL = 'loomProfiles:signInProgressChanged'
const LEGACY_LOOM_BROWSER_SESSION_PARTITION_PREFIX = 'persist:loom-browser-session-'

export type LoomProfileAvatar = {
  kind: 'initials'
  initials: string
  color: 'neutral'
}

export type LoomProfileKind = 'local' | 'cloud-linked'

export type LoomProfileCloudSummary = {
  cloudProfileId: string
  userId: string
  email: string
  displayName?: string
  activeOrgId?: string
  activeOrgName?: string
  linkedAt: number
}

export type LoomCloudOrgSummary = {
  orgId: string
  name: string
  role?: string
}

export type { LoomCloudCapabilities, LoomCloudCapabilityFlags } from './loom-cloud-capabilities'

export type LoomCloudSessionPersistence = 'none' | 'encrypted' | 'memory-only' | 'dev-plaintext'

export type LoomProfileAuthState = 'local' | 'unconfigured' | 'connected' | 'reconnect-required'

export type LoomProfileAuthStatus = {
  activeProfileId: string
  configured: boolean
  state: LoomProfileAuthState
  persistence: LoomCloudSessionPersistence
  cloud?: LoomProfileCloudSummary
  organizations?: LoomCloudOrgSummary[]
  capabilities?: LoomCloudCapabilities
  managedGate?: LoomManagedAuthGateState
  credentialError?: string
  setupMessage?: string
}

export type LoomProfileSummary = {
  id: string
  name: string
  avatar: LoomProfileAvatar
  kind: LoomProfileKind
  createdAt: number
  updatedAt: number
  lastOpenedAt: number
  cloud?: LoomProfileCloudSummary
}

export type LoomProfileIndex = {
  schemaVersion: number
  activeProfileId: string
  profiles: LoomProfileSummary[]
}

export type LoomProfileListState = {
  activeProfileId: string
  profiles: LoomProfileSummary[]
}

export type LoomProfileListResult = LoomProfileListState & {
  // Gate the multi-profile switcher; default builds use one-profile account menus.
  multiProfileUi: boolean
}

export type CreateLocalLoomProfileArgs = {
  name?: string
}

export type CreateLocalLoomProfileResult = LoomProfileListState & {
  profile: LoomProfileSummary
}

export type CreateCloudLinkedLoomProfileArgs = {
  orgId?: string
  name?: string
}

export type SwitchLoomProfileArgs = {
  profileId: string
}

/** A committed switch or move always quits; relaunch-failed means the user must reopen Loom. */
export type LoomProfileAppExit = 'relaunching' | 'relaunch-failed'

export type SwitchLoomProfileResult = {
  status: 'already-active' | LoomProfileAppExit
}

export type TransferLoomProfileProjectMode = 'move' | 'copy'

export type TransferLoomProfileProjectArgs = {
  sourceProfileId: string
  targetProfileId: string
  repoId: string
  mode: TransferLoomProfileProjectMode
}

export type FindLoomProfileProjectsByPathArgs = {
  path: string
  connectionId?: string | null
  executionHostId?: ExecutionHostId | null
  excludeProfileId?: string | null
}

export type LoomProfileProjectPresence = {
  profileId: string
  profileName: string
  profileKind: LoomProfileKind
  repoId: string
  repoName: string
}

export type FindLoomProfileProjectsByPathResult = {
  projects: LoomProfileProjectPresence[]
}

export type TransferLoomProfileProjectResult =
  | {
      status: 'transferred'
      mode: TransferLoomProfileProjectMode
      sourceProfileId: string
      targetProfileId: string
      sourceRepoId: string
      targetRepoId: string
      targetProjectId: string | null
      appExit?: LoomProfileAppExit
    }
  | {
      status: 'duplicate-target'
      sourceProfileId: string
      targetProfileId: string
      sourceRepoId: string
      duplicateRepoId: string
    }

/** A sign-in in flight; `link` is set only while the browser has not answered yet. */
export type LoomCloudSignInProgress = { link: string | null }

export type ConnectCurrentLoomProfileResult =
  | {
      status: 'connected'
      auth: LoomProfileAuthStatus
      activeProfileId: string
      profiles: LoomProfileSummary[]
    }
  | {
      status: 'unconfigured'
      auth: LoomProfileAuthStatus
    }
  | {
      status: 'cancelled'
      auth: LoomProfileAuthStatus
    }
  | {
      status: 'timed-out'
      auth: LoomProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: LoomProfileAuthStatus
      error: string
    }

export type CreateCloudLinkedLoomProfileResult =
  | {
      status: 'created'
      auth: LoomProfileAuthStatus
      activeProfileId: string
      profiles: LoomProfileSummary[]
      profile: LoomProfileSummary
    }
  | {
      status: 'unconfigured' | 'reconnect-required'
      auth: LoomProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: LoomProfileAuthStatus
      error: string
    }

export type SignOutCurrentLoomProfileResult = {
  status: 'signed-out'
  auth: LoomProfileAuthStatus
  activeProfileId: string
  profiles: LoomProfileSummary[]
}

export type SelectLoomProfileOrgArgs = {
  orgId: string
}

export type SelectLoomProfileOrgResult =
  | {
      status: 'selected'
      auth: LoomProfileAuthStatus
      activeProfileId: string
      profiles: LoomProfileSummary[]
    }
  | {
      status: 'unconfigured' | 'reconnect-required'
      auth: LoomProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: LoomProfileAuthStatus
      error: string
    }

export type RefreshCurrentLoomProfileAuthResult =
  | {
      status: 'refreshed'
      auth: LoomProfileAuthStatus
      activeProfileId: string
      profiles: LoomProfileSummary[]
    }
  | {
      status: 'local' | 'unconfigured' | 'reconnect-required'
      auth: LoomProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: LoomProfileAuthStatus
      error: string
    }

// Mirror the server’s fixed role enum so UI options cannot drift from accepted API values.
export type LoomOrgRole = 'owner' | 'admin' | 'member'

export type LoomOrgMember = {
  // Provisioned teammates without sign-in have no userId; disable mutations requiring that key.
  userId: string | null
  email: string
  displayName?: string
  role: LoomOrgRole
}

export type LoomOrgPendingInvite = {
  email: string
  role: LoomOrgRole
  createdAt: number
}

export type LoomOrgMembersRoster = {
  members: LoomOrgMember[]
  pendingInvites: LoomOrgPendingInvite[]
  viewerRole: LoomOrgRole
  canManageMembers: boolean
}

export type LoomProfileOrgMembersListArgs = {
  orgId: string
}

export type LoomProfileOrgMemberInviteArgs = {
  orgId: string
  email: string
  role: LoomOrgRole
}

export type LoomProfileOrgInviteRevokeArgs = {
  orgId: string
  email: string
}

export type LoomProfileOrgMemberChangeRoleArgs = {
  orgId: string
  userId: string
  role: LoomOrgRole
}

export type LoomProfileOrgMemberRemoveArgs = {
  orgId: string
  userId: string
}

export type LoomProfileOrgMembersListResult =
  | { status: 'ok'; roster: LoomOrgMembersRoster }
  | { status: 'unconfigured' | 'reconnect-required' }
  | { status: 'failed'; error: string }

export type LoomOrgInviteConflictReason = 'already_member' | 'already_invited'
export type LoomOrgMutationInvalidReason = 'cannot_change_own_role' | 'cannot_remove_self'

export type LoomProfileOrgMemberMutationResult =
  | { status: 'ok' }
  | { status: 'unconfigured' | 'reconnect-required' | 'forbidden' | 'not-found' }
  | { status: 'conflict'; reason: LoomOrgInviteConflictReason }
  | { status: 'invalid'; reason: LoomOrgMutationInvalidReason }
  | { status: 'failed'; error: string }

export function createDefaultLocalLoomProfile(now: number): LoomProfileSummary {
  return {
    id: DEFAULT_LOCAL_LOOM_PROFILE_ID,
    name: DEFAULT_LOCAL_LOOM_PROFILE_NAME,
    avatar: { kind: 'initials', initials: 'P', color: 'neutral' },
    kind: 'local',
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now
  }
}

function profilePartitionHash(value: string): string {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function getLoomProfileBrowserPartitionSegment(profileId: string): string {
  const safe = profileId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48) || 'profile'
  return `${safe}-${profilePartitionHash(profileId)}`
}

export function getLoomProfileBrowserDefaultPartition(profileId: string): string {
  if (profileId === DEFAULT_LOCAL_LOOM_PROFILE_ID) {
    return LOOM_BROWSER_PARTITION
  }
  return `persist:loom-profile-${getLoomProfileBrowserPartitionSegment(profileId)}-browser-default`
}

export function getLoomProfileBrowserSessionPartition(
  profileId: string,
  browserSessionProfileId: string
): string {
  if (profileId === DEFAULT_LOCAL_LOOM_PROFILE_ID) {
    return `${LEGACY_LOOM_BROWSER_SESSION_PARTITION_PREFIX}${browserSessionProfileId}`
  }
  return `persist:loom-profile-${getLoomProfileBrowserPartitionSegment(
    profileId
  )}-browser-session-${browserSessionProfileId}`
}
