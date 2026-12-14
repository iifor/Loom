import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../../api-types'
import {
  LOOM_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  LOOM_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL,
  type LoomCloudSignInProgress,
  type LoomProfileListResult,
  type SwitchLoomProfileResult,
  type TransferLoomProfileProjectResult
} from '../../../shared/loom-profiles/loom-profiles'
import { prepareAndInvokeAppRestart } from '../../renderer/restart/renderer-restart-wiring'
import { awaitBeforeUnloadCheckpoint } from '../../renderer/renderer-runtime'

export const loomProfilesApi = {
  initialManagedDevice: process.argv.includes('--loom-managed-device'),
  list: () => ipcRenderer.invoke('loomProfiles:list'),
  authStatus: () => ipcRenderer.invoke('loomProfiles:authStatus'),
  onAuthStatusChanged: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(LOOM_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(LOOM_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
  },
  onSignInProgressChanged: (
    callback: (progress: LoomCloudSignInProgress | null) => void
  ): (() => void) => {
    const listener = (_event: unknown, progress: LoomCloudSignInProgress | null): void =>
      callback(progress)
    ipcRenderer.on(LOOM_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(LOOM_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, listener)
  },
  createLocal: (args) => ipcRenderer.invoke('loomProfiles:createLocal', args),
  createCloudLinked: (args) => ipcRenderer.invoke('loomProfiles:createCloudLinked', args),
  switchProfile: (args) =>
    prepareAndInvokeAppRestart(
      window,
      (): Promise<SwitchLoomProfileResult> => ipcRenderer.invoke('loomProfiles:switch', args),
      awaitBeforeUnloadCheckpoint,
      (result) => result.status !== 'already-active'
    ),
  transferProject: async (args) => {
    const invoke = (): Promise<TransferLoomProfileProjectResult> =>
      ipcRenderer.invoke('loomProfiles:transferProject', args)
    if (args.mode !== 'move') {
      return invoke()
    }
    const current: LoomProfileListResult = await ipcRenderer.invoke('loomProfiles:list')
    if (args.sourceProfileId !== current.activeProfileId) {
      return invoke()
    }
    return prepareAndInvokeAppRestart(
      window,
      invoke,
      awaitBeforeUnloadCheckpoint,
      (result) => result.status === 'transferred' && result.appExit !== undefined
    )
  },
  findProjectProfiles: (args) => ipcRenderer.invoke('loomProfiles:findProjectProfiles', args),
  connectCurrent: () => ipcRenderer.invoke('loomProfiles:connectCurrent'),
  signInProgress: () => ipcRenderer.invoke('loomProfiles:signInProgress'),
  cancelSignIn: () => ipcRenderer.invoke('loomProfiles:cancelSignIn'),
  refreshAuth: () => ipcRenderer.invoke('loomProfiles:refreshAuth'),
  signOutCurrent: () => ipcRenderer.invoke('loomProfiles:signOutCurrent'),
  selectOrg: (args) => ipcRenderer.invoke('loomProfiles:selectOrg', args),
  orgMembersList: (args) => ipcRenderer.invoke('loomProfiles:orgMembersList', args),
  orgMemberInvite: (args) => ipcRenderer.invoke('loomProfiles:orgMemberInvite', args),
  orgInviteRevoke: (args) => ipcRenderer.invoke('loomProfiles:orgInviteRevoke', args),
  orgMemberChangeRole: (args) => ipcRenderer.invoke('loomProfiles:orgMemberChangeRole', args),
  orgMemberRemove: (args) => ipcRenderer.invoke('loomProfiles:orgMemberRemove', args),
  openCloudConsole: (args) => ipcRenderer.invoke('loomProfiles:openCloudConsole', args),
  accountDeletionPreview: () => ipcRenderer.invoke('loomProfiles:accountDeletionPreview'),
  accountDeletionStart: (args) => ipcRenderer.invoke('loomProfiles:accountDeletionStart', args)
} satisfies PreloadApi['loomProfiles']
