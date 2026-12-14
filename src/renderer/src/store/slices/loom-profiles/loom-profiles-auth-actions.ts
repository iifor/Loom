import type { StateCreator } from 'zustand'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type {
  ConnectCurrentLoomProfileResult,
  CreateCloudLinkedLoomProfileResult,
  RefreshCurrentLoomProfileAuthResult,
  SelectLoomProfileOrgResult,
  SignOutCurrentLoomProfileResult
} from '../../../../../shared/loom-profiles/loom-profiles'
import type { AppState } from '../../types'

export type LoomProfilesAuthActions = {
  createCloudLinkedLoomProfile: (args: {
    orgId?: string
    name?: string
  }) => Promise<CreateCloudLinkedLoomProfileResult | null>
  connectCurrentLoomProfile: () => Promise<ConnectCurrentLoomProfileResult | null>
  refreshCurrentLoomProfileAuth: () => Promise<RefreshCurrentLoomProfileAuthResult | null>
  signOutCurrentLoomProfile: (options?: {
    suppressSuccessToast?: boolean
  }) => Promise<SignOutCurrentLoomProfileResult | null>
  selectLoomProfileOrg: (orgId: string) => Promise<SelectLoomProfileOrgResult | null>
}

export const createLoomProfilesAuthActions: StateCreator<
  AppState,
  [],
  [],
  LoomProfilesAuthActions
> = (set, get) => {
  let nextConnectAttempt = 0
  let appliedConnectAttempt = 0

  return {
    createCloudLinkedLoomProfile: async (args) => {
      try {
        const result = await window.api.loomProfiles.createCloudLinked(args)
        set({
          loomProfileAuthStatus: result.auth,
          ...(result.status === 'created'
            ? {
                activeLoomProfileId: result.activeProfileId,
                loomProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'created') {
          toast.success(
            translate('auto.store.slices.loom.profiles.319d7cf39b', 'Cloud profile created')
          )
        } else if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.loom.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.loom.profiles.f0c9e11a6d',
              'Failed to create cloud profile'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to create Loom cloud profile:', err)
        toast.error(
          translate('auto.store.slices.loom.profiles.f0c9e11a6d', 'Failed to create cloud profile'),
          {
            description: err instanceof Error ? err.message : String(err)
          }
        )
        return null
      }
    },

    connectCurrentLoomProfile: async () => {
      const attempt = ++nextConnectAttempt
      try {
        // Pending PKCE must not block retry; newer linked waits supersede older callbacks.
        const result = await window.api.loomProfiles.connectCurrent()
        if (attempt < appliedConnectAttempt) {
          return result
        }
        const alreadyConnected = get().loomProfileAuthStatus?.state === 'connected'
        set({
          loomProfileAuthStatus: result.auth,
          ...(result.status === 'connected'
            ? {
                activeLoomProfileId: result.activeProfileId,
                loomProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'connected') {
          appliedConnectAttempt = attempt
          if (!alreadyConnected) {
            toast.success(
              translate('auto.store.slices.loom.profiles.9fcb07a796', 'Profile connected')
            )
          }
        } else if (result.status === 'unconfigured') {
          toast.error(
            translate(
              'auto.store.slices.loom.profiles.8b8fa73174',
              'Loom Cloud sign-in is not configured'
            ),
            {
              description: result.auth.setupMessage
            }
          )
        } else if (result.status === 'timed-out' && !alreadyConnected) {
          toast.error(
            translate('auto.store.slices.loom.profiles.signInTimedOut', 'Sign-in timed out')
          )
        } else if (
          result.status === 'failed' &&
          !alreadyConnected &&
          result.auth.state !== 'connected'
        ) {
          toast.error(
            translate('auto.store.slices.loom.profiles.33290e88ed', 'Failed to connect profile'),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to connect Loom profile:', err)
        if (
          attempt >= appliedConnectAttempt &&
          get().loomProfileAuthStatus?.state !== 'connected'
        ) {
          toast.error(
            translate('auto.store.slices.loom.profiles.33290e88ed', 'Failed to connect profile'),
            {
              description: err instanceof Error ? err.message : String(err)
            }
          )
        }
        return null
      }
    },

    refreshCurrentLoomProfileAuth: async () => {
      try {
        const result = await window.api.loomProfiles.refreshAuth()
        set({
          loomProfileAuthStatus: result.auth,
          ...(result.status === 'refreshed'
            ? {
                activeLoomProfileId: result.activeProfileId,
                loomProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.loom.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.loom.profiles.2f6c78a039',
              'Failed to refresh profile auth'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to refresh Loom profile auth:', err)
        toast.error(
          translate('auto.store.slices.loom.profiles.2f6c78a039', 'Failed to refresh profile auth'),
          {
            description: err instanceof Error ? err.message : String(err)
          }
        )
        return null
      }
    },

    signOutCurrentLoomProfile: async (options) => {
      nextConnectAttempt += 1
      appliedConnectAttempt = nextConnectAttempt
      try {
        const result = await window.api.loomProfiles.signOutCurrent()
        set({
          activeLoomProfileId: result.activeProfileId,
          loomProfiles: result.profiles,
          loomProfileAuthStatus: result.auth
        })
        if (!options?.suppressSuccessToast && result.auth.state !== 'connected') {
          toast.success(
            translate('auto.store.slices.loom.profiles.a37b5e6d37', 'Signed out of Loom')
          )
        }
        return result
      } catch (err) {
        console.error('Failed to sign out of Loom profile:', err)
        toast.error(translate('auto.store.slices.loom.profiles.83600521e7', 'Failed to sign out'), {
          description: err instanceof Error ? err.message : String(err)
        })
        return null
      }
    },

    selectLoomProfileOrg: async (orgId) => {
      try {
        const result = await window.api.loomProfiles.selectOrg({ orgId })
        set({
          loomProfileAuthStatus: result.auth,
          ...(result.status === 'selected'
            ? {
                activeLoomProfileId: result.activeProfileId,
                loomProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.loom.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.loom.profiles.76deec8f58',
              'Failed to switch organization'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to switch Loom profile org:', err)
        toast.error(
          translate('auto.store.slices.loom.profiles.76deec8f58', 'Failed to switch organization'),
          {
            description: err instanceof Error ? err.message : String(err)
          }
        )
        return null
      }
    }
  }
}
