import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type {
  LoomdManagedConversionResult,
  LoomdManagedPendingMigrationRow
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import { listPendingManagedLoomdMigrations } from '../../../managed-server/lifecycle/loomd-managed-migration-status'
import { convertSshTargetToManagedLoomd } from '../../../managed-server/lifecycle/loomd-runtime-conversion'
import { conversionCollaborators } from '../../../managed-server/lifecycle/loomd-runtime-conversion-wiring'
import { requiredString } from './loomd-runtime-lifecycle-handlers'

export function registerLoomdRuntimeConversionHandlers(
  getUserDataPath: () => string,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:convertSshHostToManagedLoomd',
    (
      _event,
      args: { sshTargetId: string; name: string }
    ): Promise<LoomdManagedConversionResult> => {
      return convertSshTargetToManagedLoomd(getUserDataPath(), {
        sshTargetId: requiredString(args?.sshTargetId, 'SSH target'),
        name: requiredString(args?.name, 'Server name'),
        ...conversionCollaborators()
      })
    }
  )
  ipc.handle(
    'runtimeEnvironments:listPendingLoomdMigrations',
    (): LoomdManagedPendingMigrationRow[] => listPendingManagedLoomdMigrations(getUserDataPath())
  )
}
