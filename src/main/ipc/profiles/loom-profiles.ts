import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type {
  LoomProfileAuthStatus,
  LoomProfileListResult
} from '../../../shared/loom-profiles/loom-profiles'
import { getLoomProfileListState } from '../../loom-profiles/profile-index-store'
import { isMultiProfileUiEnabled } from '../../loom-profiles/profile-ui-scope'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'
import type { RegisterLoomProfileHandlersOptions } from './loom-profile-action-handlers'

const LOCAL_PROFILE_CHANNELS = [
  'loomProfiles:createLocal',
  'loomProfiles:switch',
  'loomProfiles:transferProject',
  'loomProfiles:findProjectProfiles'
] as const

export function registerLoomProfileHandlers(
  store: Store,
  options: RegisterLoomProfileHandlersOptions = {}
): void {
  const readProfiles = (): LoomProfileListResult => ({
    ...getLoomProfileListState(),
    multiProfileUi: isMultiProfileUiEnabled()
  })
  ipcMain.handle('loomProfiles:list', readProfiles)

  ipcMain.handle('loomProfiles:authStatus', (): LoomProfileAuthStatus => ({
    activeProfileId: readProfiles().activeProfileId,
    configured: false,
    state: 'unconfigured',
    persistence: 'none'
  }))
  ipcMain.handle('loomProfiles:signInProgress', () => null)

  registerLazyIpcHandleGroup(LOCAL_PROFILE_CHANNELS, async (ipc) => {
    const { registerLoomProfileActionHandlers } = await import('./loom-profile-action-handlers')
    registerLoomProfileActionHandlers(store, options, ipc)
  })
}
