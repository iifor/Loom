import { app, ipcMain } from 'electron'
import { desktopChatCreationHistory } from '../../runtime/client/navigation/desktop-chat-creation-history'

export function registerRuntimeHostHandlers(): void {
  // Older sessions and the renderer still read these catalogs during local startup.
  for (const channel of [
    'ssh:listTargets',
    'ssh:listPortForwards',
    'runtimeEnvironments:list',
    'runtimeEnvironments:getStatusSnapshots',
    'runtimeEnvironments:listRelayedWslHosts',
    'runtimeEnvironments:listPortForwards',
    'runtimeEnvironments:takeRestoredPortForwardMoves',
    'legacyRelayBridge:listPanes',
    'ephemeralVm:listRuntimes',
    'ephemeralVm:listPendingCheckouts'
  ]) {
    ipcMain.handle(channel, () => [])
  }
  ipcMain.handle('ephemeralVm:publishPendingCheckouts', () => undefined)
  ipcMain.handle('sharedBotHosts:list', () => ({ hosts: [], sharing: false }))
  ipcMain.handle('ssh:listRemovedTargetLabels', () => ({}))
  ipcMain.handle('runtimeEnvironments:desktopCreatedChatIds', () =>
    desktopChatCreationHistory(app.getPath('userData')).sessionIds()
  )
}
