import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../../api-types'
import {
  LOOM_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  type LoomProfileListResult,
  type SwitchLoomProfileResult,
  type TransferLoomProfileProjectResult
} from '../../../shared/loom-profiles/loom-profiles'
import { prepareAndInvokeAppRestart } from '../../renderer/restart/renderer-restart-wiring'
import { awaitBeforeUnloadCheckpoint } from '../../renderer/renderer-runtime'

const list = (): Promise<LoomProfileListResult> => ipcRenderer.invoke('loomProfiles:list')
const authStatus: PreloadApi['loomProfiles']['authStatus'] = () =>
  ipcRenderer.invoke('loomProfiles:authStatus')
const unavailable = async () => ({ status: 'unconfigured' as const })
const unavailableWithAuth = async () => ({
  status: 'unconfigured' as const,
  auth: await authStatus()
})

export const loomProfilesApi = {
  initialManagedDevice: process.argv.includes('--loom-managed-device'),
  list,
  authStatus,
  onAuthStatusChanged: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(LOOM_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(LOOM_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
  },
  onSignInProgressChanged: () => () => {},
  createLocal: (args) => ipcRenderer.invoke('loomProfiles:createLocal', args),
  createCloudLinked: unavailableWithAuth,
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
  connectCurrent: unavailableWithAuth,
  signInProgress: async () => null,
  cancelSignIn: async () => {},
  refreshAuth: unavailableWithAuth,
  signOutCurrent: async () => ({
    ...(await list()),
    status: 'signed-out',
    auth: await authStatus()
  }),
  selectOrg: unavailableWithAuth,
  orgMembersList: unavailable,
  orgMemberInvite: unavailable,
  orgInviteRevoke: unavailable,
  orgMemberChangeRole: unavailable,
  orgMemberRemove: unavailable,
  openCloudConsole: unavailable,
  accountDeletionPreview: unavailable,
  accountDeletionStart: async () => ({
    status: 'failed',
    error: 'Cloud accounts are unavailable.',
    errorCode: 'unconfigured'
  })
} satisfies PreloadApi['loomProfiles']
