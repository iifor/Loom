import type { PreloadApi } from '../../../../../preload/api-types'
import {
  DEFAULT_LOCAL_LOOM_PROFILE_ID,
  createDefaultLocalLoomProfile
} from '../../../../../shared/loom-profiles/loom-profiles'
import { noopUnsubscribe } from '../web-storage'

export function createWebLoomProfilesApi(): Partial<PreloadApi> {
  const webLoomProfileAuthStatus = () =>
    Promise.resolve({
      activeProfileId: DEFAULT_LOCAL_LOOM_PROFILE_ID,
      configured: false,
      state: 'unconfigured' as const,
      persistence: 'none' as const,
      setupMessage: 'Loom Cloud sign-in is not available in the browser fallback.'
    })
  return {
    loomProfiles: {
      list: () =>
        Promise.resolve({
          activeProfileId: DEFAULT_LOCAL_LOOM_PROFILE_ID,
          profiles: [createDefaultLocalLoomProfile(0)],
          multiProfileUi: false
        }),
      authStatus: webLoomProfileAuthStatus,
      onAuthStatusChanged: () => noopUnsubscribe,
      onSignInProgressChanged: () => noopUnsubscribe,
      createLocal: () =>
        Promise.resolve({
          activeProfileId: DEFAULT_LOCAL_LOOM_PROFILE_ID,
          profiles: [createDefaultLocalLoomProfile(0)],
          profile: createDefaultLocalLoomProfile(0)
        }),
      createCloudLinked: async () => ({
        status: 'unconfigured',
        auth: await webLoomProfileAuthStatus()
      }),
      switchProfile: () => Promise.resolve({ status: 'already-active' }),
      transferProject: (args) =>
        Promise.resolve({
          status: 'duplicate-target',
          sourceProfileId: args.sourceProfileId,
          targetProfileId: args.targetProfileId,
          sourceRepoId: args.repoId,
          duplicateRepoId: args.repoId
        }),
      findProjectProfiles: async () => ({ projects: [] }),
      connectCurrent: async () => ({
        status: 'unconfigured',
        auth: await webLoomProfileAuthStatus()
      }),
      signInProgress: async () => null,
      cancelSignIn: async () => {},
      refreshAuth: async () => ({
        status: 'unconfigured',
        auth: await webLoomProfileAuthStatus()
      }),
      signOutCurrent: async () => ({
        status: 'signed-out',
        auth: await webLoomProfileAuthStatus(),
        activeProfileId: DEFAULT_LOCAL_LOOM_PROFILE_ID,
        profiles: [createDefaultLocalLoomProfile(0)]
      }),
      selectOrg: async () => ({
        status: 'unconfigured',
        auth: await webLoomProfileAuthStatus()
      }),
      orgMembersList: async () => ({ status: 'unconfigured' }),
      orgMemberInvite: async () => ({ status: 'unconfigured' }),
      orgInviteRevoke: async () => ({ status: 'unconfigured' }),
      orgMemberChangeRole: async () => ({ status: 'unconfigured' }),
      orgMemberRemove: async () => ({ status: 'unconfigured' }),
      openCloudConsole: async () => ({ status: 'unconfigured' }),
      accountDeletionPreview: async () => ({ status: 'unconfigured' }),
      accountDeletionStart: async () => ({
        status: 'failed',
        error: '',
        errorCode: 'unconfigured'
      })
    }
  }
}
