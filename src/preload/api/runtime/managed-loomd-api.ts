/** Managed loomd servers over SSH; desktop-only, so web clients leave it undefined. */
import { ipcRenderer } from 'electron'
import type {
  LoomdDeltaMovePreview,
  LoomdDeltaMoveResult,
  LoomdManagedCancelStopResult,
  LoomdManagedConversionResult,
  LoomdManagedDeployResult,
  LoomdManagedForgetResult,
  LoomdManagedPastLiveTerminals,
  LoomdManagedPendingMigrationRow,
  LoomdManagedRecoveryResult,
  LoomdManagedRestartResult,
  LoomdManagedStaleLockReclaimRequest,
  LoomdManagedStaleLockReclaimResult,
  LoomdManagedRollbackResult,
  LoomdManagedRuntimeStatus,
  LoomdManagedStopResult
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import type { PublicKnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type {
  RuntimeSshAccessLinkRequest,
  RuntimeSshAccessUnlinkRequest
} from '../../../shared/remote-runtime/host-catalog/runtime-ssh-access'

export type ManagedLoomdPreloadApi = {
  deploy: (args: {
    name: string
    sshTargetId: string
    force?: boolean
  }) => Promise<LoomdManagedDeployResult>
  getStatus: (args: { selector: string }) => Promise<LoomdManagedRuntimeStatus>
  update: (args: {
    selector: string
    force?: boolean
    pastLiveTerminals?: LoomdManagedPastLiveTerminals
  }) => Promise<LoomdManagedDeployResult>
  rollback: (args: { selector: string }) => Promise<LoomdManagedRollbackResult>
  recover: (args: {
    selector: string
    /** Restore the snapshot over state a rejected build changed; see LOOMD_RECOVERY_CHANGED_STATE_CODE. */
    acceptChangedState?: boolean
  }) => Promise<LoomdManagedRecoveryResult>
  /** Restarts from this client's SSH session; refused while terminals run. */
  restart: (args: { selector: string }) => Promise<LoomdManagedRestartResult>
  /** Without `yes`, only reports whether the host's instance lock may be cleared. */
  reclaimStaleLock: (
    args: { selector: string } & LoomdManagedStaleLockReclaimRequest
  ) => Promise<LoomdManagedStaleLockReclaimResult>
  stop: (args: { selector: string }) => Promise<LoomdManagedStopResult>
  cancelStop: (args: { selector: string }) => Promise<LoomdManagedCancelStopResult>
  forget: (args: { selector: string }) => Promise<LoomdManagedForgetResult>
  linkSshAccess: (args: RuntimeSshAccessLinkRequest) => Promise<PublicKnownRuntimeEnvironment>
  unlinkSshAccess: (args: RuntimeSshAccessUnlinkRequest) => Promise<PublicKnownRuntimeEnvironment>
  convertSshHost: (args: {
    sshTargetId: string
    name: string
  }) => Promise<LoomdManagedConversionResult>
  listPendingMigrations: () => Promise<LoomdManagedPendingMigrationRow[]>
  previewDeltaMove: (args: { sshTargetId: string }) => Promise<LoomdDeltaMovePreview>
  moveDelta: (args: { sshTargetId: string }) => Promise<LoomdDeltaMoveResult>
  keepServerVersion: (args: { sshTargetId: string }) => Promise<void>
  /** "Move anyway": the next connect leaves what can't move on this desktop. */
  allowMoveLeavingBehind: (args: { sshTargetId: string }) => Promise<void>
}

export const managedLoomdApi: ManagedLoomdPreloadApi = {
  deploy: (args) => ipcRenderer.invoke('runtimeEnvironments:deployLoomd', args),
  getStatus: (args) => ipcRenderer.invoke('runtimeEnvironments:getLoomdStatus', args),
  update: (args) => ipcRenderer.invoke('runtimeEnvironments:updateLoomd', args),
  rollback: (args) => ipcRenderer.invoke('runtimeEnvironments:rollbackLoomd', args),
  recover: (args) => ipcRenderer.invoke('runtimeEnvironments:recoverLoomd', args),
  restart: (args) => ipcRenderer.invoke('runtimeEnvironments:restartLoomd', args),
  reclaimStaleLock: (args) => ipcRenderer.invoke('runtimeEnvironments:reclaimLoomdStaleLock', args),
  stop: (args) => ipcRenderer.invoke('runtimeEnvironments:stopLoomd', args),
  cancelStop: (args) => ipcRenderer.invoke('runtimeEnvironments:cancelLoomdStop', args),
  forget: (args) => ipcRenderer.invoke('runtimeEnvironments:forgetLoomd', args),
  linkSshAccess: (args) => ipcRenderer.invoke('runtimeEnvironments:linkSshAccess', args),
  unlinkSshAccess: (args) => ipcRenderer.invoke('runtimeEnvironments:unlinkSshAccess', args),
  convertSshHost: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:convertSshHostToManagedLoomd', args),
  listPendingMigrations: () => ipcRenderer.invoke('runtimeEnvironments:listPendingLoomdMigrations'),
  previewDeltaMove: (args) => ipcRenderer.invoke('runtimeEnvironments:previewLoomdDeltaMove', args),
  moveDelta: (args) => ipcRenderer.invoke('runtimeEnvironments:moveLoomdDelta', args),
  keepServerVersion: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:keepLoomdServerVersion', args),
  allowMoveLeavingBehind: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:allowLoomdMoveLeavingBehind', args)
}
