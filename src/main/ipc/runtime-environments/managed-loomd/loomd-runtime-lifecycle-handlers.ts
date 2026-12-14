import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type { LoomdManagedRuntimeStatus } from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import { createManagedLoomdEnvironment } from '../../../managed-server/lifecycle/loomd-runtime-deployment'
import { getManagedLoomdRuntimeStatus } from '../../../managed-server/lifecycle/loomd-runtime-status'

export function registerLoomdRuntimeLifecycleHandlers(
  options: {
    getUserDataPath: () => string
  },
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:deployLoomd',
    async (_event, args: { name: string; sshTargetId: string; force?: boolean }) =>
      createManagedLoomdEnvironment(options.getUserDataPath(), {
        name: requiredString(args?.name, 'Server name'),
        sshTargetId: requiredString(args?.sshTargetId, 'SSH target'),
        force: args?.force === true
      })
  )
  ipc.handle(
    'runtimeEnvironments:getLoomdStatus',
    (_event, args: { selector: string }): Promise<LoomdManagedRuntimeStatus> =>
      getManagedLoomdRuntimeStatus(
        options.getUserDataPath(),
        requiredString(args?.selector, 'Server')
      )
  )
}

export function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} is required.`)
  }
  return value.trim()
}
