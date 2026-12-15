import type { Store } from '../../persistence/loading-store/store'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'

export const NOTEBOOK_IPC_CHANNELS = [
  'notebook:listPythonEnvironments',
  'notebook:describePython',
  'notebook:startKernel',
  'notebook:installIpykernel',
  'notebook:createVenv',
  'notebook:execute',
  'notebook:interrupt',
  'notebook:shutdownKernel'
] as const

export const LOOM_UNINSTALL_IPC_CHANNELS = [
  'loomUninstall:getPlan',
  'loomUninstall:runStep',
  'loomUninstall:finish'
] as const

export const BITBUCKET_IPC_CHANNELS = [
  'bitbucket:connect',
  'bitbucket:disconnect',
  'bitbucket:status'
] as const

export const EXPORT_IPC_CHANNELS = ['export:html-to-pdf'] as const
export const LINK_PREVIEW_IPC_CHANNELS = ['linkPreview:get'] as const

export function registerLazyRareIpcHandlers(store: Store): void {
  registerLazyIpcHandleGroup(LOOM_UNINSTALL_IPC_CHANNELS, async (ipc) => {
    const { registerLoomUninstallHandlers } = await import('../loom-uninstall')
    registerLoomUninstallHandlers(store, ipc)
  })
  registerLazyIpcHandleGroup(BITBUCKET_IPC_CHANNELS, async (ipc) => {
    const { registerBitbucketHandlers } = await import('../source-control/bitbucket')
    registerBitbucketHandlers(ipc)
  })
  registerLazyIpcHandleGroup(EXPORT_IPC_CHANNELS, async (ipc) => {
    const { registerExportHandlers } = await import('../export')
    registerExportHandlers(ipc)
  })
  registerLazyIpcHandleGroup(NOTEBOOK_IPC_CHANNELS, async (ipc) => {
    const { registerNotebookHandlers } = await import('../notebook')
    registerNotebookHandlers(store, ipc)
  })
  registerLazyIpcHandleGroup(LINK_PREVIEW_IPC_CHANNELS, async (ipc) => {
    const { registerLinkPreviewHandlers } = await import('../link-preview')
    registerLinkPreviewHandlers(ipc)
  })
}
