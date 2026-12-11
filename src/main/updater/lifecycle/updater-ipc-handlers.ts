import { app, ipcMain } from 'electron'

export function registerUpdaterHandlers(): void {
  ipcMain.removeHandler('updater:getVersion')
  ipcMain.handle('updater:getVersion', () => app.getVersion())
}
