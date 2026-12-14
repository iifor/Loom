import type {
  AccountDeletionPreviewResult,
  AccountDeletionStartArgs,
  AccountDeletionStartResult
} from '../../../shared/loom-profiles/account-deletion'
import type {
  LoomCloudSignInProgress,
  ConnectCurrentLoomProfileResult,
  CreateCloudLinkedLoomProfileArgs,
  CreateCloudLinkedLoomProfileResult,
  CreateLocalLoomProfileArgs,
  CreateLocalLoomProfileResult,
  FindLoomProfileProjectsByPathArgs,
  FindLoomProfileProjectsByPathResult,
  LoomProfileAuthStatus,
  LoomProfileListResult,
  LoomProfileOrgInviteRevokeArgs,
  LoomProfileOrgMemberChangeRoleArgs,
  LoomProfileOrgMemberInviteArgs,
  LoomProfileOrgMemberMutationResult,
  LoomProfileOrgMemberRemoveArgs,
  LoomProfileOrgMembersListArgs,
  LoomProfileOrgMembersListResult,
  RefreshCurrentLoomProfileAuthResult,
  SelectLoomProfileOrgArgs,
  SelectLoomProfileOrgResult,
  SignOutCurrentLoomProfileResult,
  SwitchLoomProfileArgs,
  SwitchLoomProfileResult,
  TransferLoomProfileProjectArgs,
  TransferLoomProfileProjectResult
} from '../../../shared/loom-profiles/loom-profiles'
import type {
  LoomCloudConsoleOpenArgs,
  LoomCloudConsoleOpenResult
} from '../../../shared/loom-cloud-console'

export type LoomProfileApi = {
  /** True when main detected an OS managed policy at birth, before async authStatus resolves. */
  initialManagedDevice?: boolean
  list: () => Promise<LoomProfileListResult>
  authStatus: () => Promise<LoomProfileAuthStatus>
  /** Fires when main changed the stored auth status on its own (e.g. a revoked session). */
  onAuthStatusChanged: (callback: () => void) => () => void
  createLocal: (args?: CreateLocalLoomProfileArgs) => Promise<CreateLocalLoomProfileResult>
  createCloudLinked: (
    args?: CreateCloudLinkedLoomProfileArgs
  ) => Promise<CreateCloudLinkedLoomProfileResult>
  switchProfile: (args: SwitchLoomProfileArgs) => Promise<SwitchLoomProfileResult>
  transferProject: (
    args: TransferLoomProfileProjectArgs
  ) => Promise<TransferLoomProfileProjectResult>
  findProjectProfiles: (
    args: FindLoomProfileProjectsByPathArgs
  ) => Promise<FindLoomProfileProjectsByPathResult>
  connectCurrent: () => Promise<ConnectCurrentLoomProfileResult>
  signInProgress: () => Promise<LoomCloudSignInProgress | null>
  onSignInProgressChanged: (
    callback: (progress: LoomCloudSignInProgress | null) => void
  ) => () => void
  cancelSignIn: () => Promise<void>
  refreshAuth: () => Promise<RefreshCurrentLoomProfileAuthResult>
  signOutCurrent: () => Promise<SignOutCurrentLoomProfileResult>
  selectOrg: (args: SelectLoomProfileOrgArgs) => Promise<SelectLoomProfileOrgResult>
  orgMembersList: (args: LoomProfileOrgMembersListArgs) => Promise<LoomProfileOrgMembersListResult>
  orgMemberInvite: (
    args: LoomProfileOrgMemberInviteArgs
  ) => Promise<LoomProfileOrgMemberMutationResult>
  orgInviteRevoke: (
    args: LoomProfileOrgInviteRevokeArgs
  ) => Promise<LoomProfileOrgMemberMutationResult>
  orgMemberChangeRole: (
    args: LoomProfileOrgMemberChangeRoleArgs
  ) => Promise<LoomProfileOrgMemberMutationResult>
  orgMemberRemove: (
    args: LoomProfileOrgMemberRemoveArgs
  ) => Promise<LoomProfileOrgMemberMutationResult>
  /** Opens a web console page in the system browser, signed in when auth issues a ticket. */
  openCloudConsole: (args: LoomCloudConsoleOpenArgs) => Promise<LoomCloudConsoleOpenResult>
  accountDeletionPreview: () => Promise<AccountDeletionPreviewResult>
  accountDeletionStart: (args: AccountDeletionStartArgs) => Promise<AccountDeletionStartResult>
}
