import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../../api-types'

export const diagnosticsApi = {
  readFrameWindowState: () => ipcRenderer.invoke('diagnostics:readFrameWindowState')
} satisfies PreloadApi['diagnostics']
