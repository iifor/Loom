import type { StateCreator } from 'zustand'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type {
  LoomCloudSignInProgress,
  LoomProfileAuthStatus,
  LoomProfileSummary,
  SwitchLoomProfileResult,
  TransferLoomProfileProjectArgs,
  TransferLoomProfileProjectResult
} from '../../../../../shared/loom-profiles/loom-profiles'
import type { AppState } from '../../types'
import {
  createLoomProfilesAuthActions,
  type LoomProfilesAuthActions
} from './loom-profiles-auth-actions'

export type LoomProfilesSlice = LoomProfilesAuthActions & {
  loomProfiles: LoomProfileSummary[]
  activeLoomProfileId: string | null
  loomProfileAuthStatus: LoomProfileAuthStatus | null
  loomProfileAuthStatusError: string | null
  loomProfileSignInProgress: LoomCloudSignInProgress | null
  loomProfilesMultiProfileUi: boolean
  loomProfilesLoading: boolean
  loomProfileSwitching: boolean
  fetchLoomProfiles: () => Promise<void>
  fetchLoomProfileAuthStatus: () => Promise<LoomProfileAuthStatus | null>
  createLocalLoomProfile: (name?: string) => Promise<LoomProfileSummary | null>
  switchLoomProfile: (profileId: string) => Promise<SwitchLoomProfileResult | null>
  transferLoomProfileProject: (
    args: TransferLoomProfileProjectArgs
  ) => Promise<TransferLoomProfileProjectResult | null>
}

function formatAuthStatusError(err: unknown): string {
  return err instanceof Error && err.message.trim().length > 0
    ? err.message
    : translate(
        'auto.store.slices.loom.profiles.authStatusFailed',
        'Could not verify your organization sign-in status.'
      )
}

export const createLoomProfilesSlice: StateCreator<AppState, [], [], LoomProfilesSlice> = (
  set,
  get,
  api
) => ({
  loomProfiles: [],
  activeLoomProfileId: null,
  loomProfileAuthStatus: null,
  loomProfileAuthStatusError: null,
  loomProfileSignInProgress: null,
  loomProfilesMultiProfileUi: false,
  loomProfilesLoading: false,
  loomProfileSwitching: false,

  fetchLoomProfiles: async () => {
    set({ loomProfilesLoading: true })
    try {
      const [state, authStatus] = await Promise.all([
        window.api.loomProfiles.list(),
        window.api.loomProfiles.authStatus()
      ])
      set({
        activeLoomProfileId: state.activeProfileId,
        loomProfiles: state.profiles,
        loomProfilesMultiProfileUi: state.multiProfileUi,
        loomProfileAuthStatus: authStatus,
        loomProfileAuthStatusError: null,
        loomProfilesLoading: false
      })
    } catch (err) {
      console.error('Failed to fetch Loom profiles:', err)
      set({
        loomProfilesLoading: false,
        ...(get().loomProfileAuthStatus === null
          ? { loomProfileAuthStatusError: formatAuthStatusError(err) }
          : {})
      })
    }
  },

  fetchLoomProfileAuthStatus: async () => {
    try {
      const authStatus = await window.api.loomProfiles.authStatus()
      set({ loomProfileAuthStatus: authStatus, loomProfileAuthStatusError: null })
      return authStatus
    } catch (err) {
      console.error('Failed to fetch Loom profile auth status:', err)
      set({ loomProfileAuthStatusError: formatAuthStatusError(err) })
      return null
    }
  },

  createLocalLoomProfile: async (name) => {
    try {
      const state = await window.api.loomProfiles.createLocal({ name })
      set({
        activeLoomProfileId: state.activeProfileId,
        loomProfiles: state.profiles
      })
      void get().fetchLoomProfileAuthStatus()
      return state.profile
    } catch (err) {
      console.error('Failed to create Loom profile:', err)
      toast.error(
        translate('auto.store.slices.loom.profiles.612f7f6861', 'Failed to create profile'),
        {
          description: err instanceof Error ? err.message : String(err)
        }
      )
      return null
    }
  },

  ...createLoomProfilesAuthActions(set, get, api),

  switchLoomProfile: async (profileId) => {
    if (!profileId || profileId === get().activeLoomProfileId) {
      return { status: 'already-active' }
    }
    set({ loomProfileSwitching: true })
    try {
      const result = await window.api.loomProfiles.switchProfile({ profileId })
      if (result?.status !== 'relaunching' && result?.status !== 'relaunch-failed') {
        // Only a committed switch locks the switcher; stale already-active answers must unlock it.
        set({ loomProfileSwitching: false })
      }
      return result
    } catch (err) {
      console.error('Failed to switch Loom profile:', err)
      set({ loomProfileSwitching: false })
      toast.error(
        translate('auto.store.slices.loom.profiles.7d4bc516ee', 'Failed to switch profile'),
        {
          description: err instanceof Error ? err.message : String(err)
        }
      )
      return null
    }
  },

  transferLoomProfileProject: async (args) => {
    try {
      const result = await window.api.loomProfiles.transferProject(args)
      if (result.status === 'duplicate-target') {
        toast.error(
          translate(
            'auto.store.slices.loom.profiles.f518e89aa5',
            'Project already exists in that profile'
          )
        )
      }
      if (result.status === 'transferred' && result.appExit) {
        set({ loomProfileSwitching: true })
      }
      return result
    } catch (err) {
      console.error('Failed to transfer Loom profile project:', err)
      toast.error(
        translate('auto.store.slices.loom.profiles.f03ae7f27b', 'Failed to transfer project'),
        {
          description: err instanceof Error ? err.message : String(err)
        }
      )
      return null
    }
  }
})
