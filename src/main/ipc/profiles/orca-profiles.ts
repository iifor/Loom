import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type {
  OrcaProfileAuthStatus,
  OrcaProfileListResult
} from '../../../shared/orca-profiles/orca-profiles'
import { getOrcaProfileListState } from '../../orca-profiles/profile-index-store'
import { isMultiProfileUiEnabled } from '../../orca-profiles/profile-ui-scope'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'
import type { RegisterOrcaProfileHandlersOptions } from './orca-profile-action-handlers'

const LOCAL_PROFILE_CHANNELS = [
  'orcaProfiles:createLocal',
  'orcaProfiles:switch',
  'orcaProfiles:transferProject',
  'orcaProfiles:findProjectProfiles'
] as const

export function registerOrcaProfileHandlers(
  store: Store,
  options: RegisterOrcaProfileHandlersOptions = {}
): void {
  const readProfiles = (): OrcaProfileListResult => ({
    ...getOrcaProfileListState(),
    multiProfileUi: isMultiProfileUiEnabled()
  })
  ipcMain.handle('orcaProfiles:list', readProfiles)

  ipcMain.handle('orcaProfiles:authStatus', (): OrcaProfileAuthStatus => ({
    activeProfileId: readProfiles().activeProfileId,
    configured: false,
    state: 'unconfigured',
    persistence: 'none'
  }))
  ipcMain.handle('orcaProfiles:signInProgress', () => null)

  registerLazyIpcHandleGroup(LOCAL_PROFILE_CHANNELS, async (ipc) => {
    const { registerOrcaProfileActionHandlers } = await import('./orca-profile-action-handlers')
    registerOrcaProfileActionHandlers(store, options, ipc)
  })
}
