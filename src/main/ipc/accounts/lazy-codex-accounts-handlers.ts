import type { CodexAccountService } from '../../codex-accounts/service'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'

const CODEX_ACCOUNT_IPC_CHANNELS = [
  'codexAccounts:listStalePanes',
  'codexAccounts:listRecordedPaneLanes',
  'codexAccounts:forgetStalePanes',
  'codexAccounts:list'
] as const

export function registerLazyCodexAccountHandlers(
  codexAccounts: CodexAccountService,
  getSettings?: () => GlobalSettings
): void {
  registerLazyIpcHandleGroup(CODEX_ACCOUNT_IPC_CHANNELS, async (ipc) => {
    const { registerCodexAccountHandlers } = await import('./codex-accounts')
    registerCodexAccountHandlers(codexAccounts, getSettings, ipc, {
      registerStartupListeners: false
    })
  })
}
