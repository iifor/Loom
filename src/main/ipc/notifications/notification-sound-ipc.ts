import { ipcMain } from 'electron'
import { readFile, stat } from 'node:fs/promises'
import type { Store } from '../../persistence/loading-store/store'
import type {
  NotificationSoundDataResult,
  NotificationSoundPathResult
} from '../../../shared/notifications/notification-settings-types'
import { getSelectedNotificationSoundPath } from './notification-sound-selection'
import { isLoomSilencedByFocus } from '../../notifications/notification-focus-state'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

const MAX_NOTIFICATION_SOUND_BYTES = 10 * 1024 * 1024

export function registerNotificationSoundHandlers(
  store: Store,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  // Return paths so preload caching avoids repeat 10MB sound transfers.
  if (ipc === ipcMain) {
    ipcMain.removeHandler('notifications:resolveSoundPath')
  }
  ipc.handle(
    'notifications:resolveSoundPath',
    async (_event, options?: { force?: boolean }): Promise<NotificationSoundPathResult> => {
      // In-app playback bypasses OS notification muting; explicit previews bypass this gate.
      if (options?.force !== true && (await isLoomSilencedByFocus())) {
        return { ok: false, reason: 'focus-active' }
      }
      const path = getSelectedNotificationSoundPath(store.getSettings().notifications)
      return path ? { ok: true, path } : { ok: false, reason: 'missing-path' }
    }
  )

  if (ipc === ipcMain) {
    ipcMain.removeHandler('notifications:loadSound')
  }
  ipc.handle('notifications:loadSound', async (): Promise<NotificationSoundDataResult> => {
    const path = getSelectedNotificationSoundPath(store.getSettings().notifications)
    if (!path) {
      return { ok: false, reason: 'missing-path' }
    }
    try {
      const fileStat = await stat(path)
      if (!fileStat.isFile()) {
        return { ok: false, reason: 'invalid-path' }
      }
      if (fileStat.size > MAX_NOTIFICATION_SOUND_BYTES) {
        return { ok: false, reason: 'too-large' }
      }

      const data = await readFile(path)
      return { ok: true, data: new Uint8Array(data), mimeType: 'audio/mpeg', path }
    } catch {
      return { ok: false, reason: 'read-failed' }
    }
  })
}
