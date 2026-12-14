import { ipcRenderer } from 'electron'
import type {
  LoomUninstallFinishAction,
  LoomUninstallPlan,
  LoomUninstallRunStepArgs
} from '../../../shared/uninstall/loom-uninstall-types'
import type { PreloadApi } from '../../api-types'

export const loomUninstallApi = {
  getPlan: (): Promise<LoomUninstallPlan> => ipcRenderer.invoke('loomUninstall:getPlan'),
  runStep: (args: LoomUninstallRunStepArgs): Promise<LoomUninstallPlan> =>
    ipcRenderer.invoke('loomUninstall:runStep', args),
  finish: (action: LoomUninstallFinishAction): Promise<void> =>
    ipcRenderer.invoke('loomUninstall:finish', action)
} satisfies PreloadApi['loomUninstall']
