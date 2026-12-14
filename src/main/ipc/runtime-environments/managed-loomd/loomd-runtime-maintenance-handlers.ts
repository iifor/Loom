import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import { registerManagedServerActions } from '../../../runtime/hosts/management/managed-server-actions-registry'
import {
  createManagedLoomdActions,
  reclaimManagedLoomdStaleLock,
  restartManagedLoomd,
  type ManagedLoomdActionOptions
} from './managed-loomd-actions'
import { requiredString } from './loomd-runtime-lifecycle-handlers'

export function registerLoomdRuntimeMaintenanceHandlers(
  options: ManagedLoomdActionOptions,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const actions = createManagedLoomdActions(options)
  // CLI runtime RPC uses these same managedServer actions.
  registerManagedServerActions(actions)
  ipc.handle(
    'runtimeEnvironments:updateLoomd',
    async (
      _event,
      args: {
        selector: string
        force?: boolean
        pastLiveTerminals?: { incumbentVersion?: unknown; uncounted?: unknown }
      }
    ) => {
      const incumbentVersion = args?.pastLiveTerminals?.incumbentVersion
      const pastLiveTerminals =
        args?.pastLiveTerminals &&
        (typeof incumbentVersion === 'string' || incumbentVersion === null)
          ? {
              incumbentVersion,
              ...(args.pastLiveTerminals.uncounted === true ? { uncounted: true as const } : {})
            }
          : undefined
      return actions.update(
        requiredString(args?.selector, 'Server'),
        args?.force === true,
        pastLiveTerminals
      )
    }
  )
  ipc.handle('runtimeEnvironments:rollbackLoomd', async (_event, args: { selector: string }) =>
    actions.rollback(requiredString(args?.selector, 'Server'))
  )
  ipc.handle(
    'runtimeEnvironments:recoverLoomd',
    async (_event, args: { selector: string; acceptChangedState?: boolean }) =>
      actions.recover(requiredString(args?.selector, 'Server'), args?.acceptChangedState === true)
  )
  ipc.handle('runtimeEnvironments:restartLoomd', async (_event, args: { selector: string }) =>
    restartManagedLoomd(options, requiredString(args?.selector, 'Server'))
  )
  ipc.handle(
    'runtimeEnvironments:reclaimLoomdStaleLock',
    async (_event, args: { selector: string; yes?: boolean; expectNonce?: string }) =>
      reclaimManagedLoomdStaleLock(
        options,
        requiredString(args?.selector, 'Server'),
        // A confirmation without the checked record's nonce could clear a lock written since.
        args?.yes === true
          ? { yes: true, expectNonce: requiredString(args.expectNonce, 'The checked lock') }
          : { yes: false }
      )
  )
  ipc.handle('runtimeEnvironments:stopLoomd', async (_event, args: { selector: string }) =>
    actions.stop(requiredString(args?.selector, 'Server'))
  )
  ipc.handle('runtimeEnvironments:cancelLoomdStop', async (_event, args: { selector: string }) =>
    actions.cancelStop(requiredString(args?.selector, 'Server'))
  )
  ipc.handle('runtimeEnvironments:forgetLoomd', async (_event, args: { selector: string }) =>
    actions.forget(requiredString(args?.selector, 'Server'))
  )
}
