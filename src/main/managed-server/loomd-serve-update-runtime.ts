// Plain-Node runtime entrypoint loaded by `loom serve --supervise` update helpers after electron-vite replaces out/main.
export { evaluateLoomdActivation } from './activation/loomd-activation-gate'
export {
  resolveLoomdActivationReadinessTimeout,
  withLoomdActivationLock
} from './activation/loomd-activation-lock'
export { withActivatedVersion } from './activation/loomd-activation-record'
export { captureLoomdActivationSnapshot } from './activation/loomd-activation-snapshot-capture'
export {
  readLoomdCandidateProcess,
  loomdCandidateWasLastOwner,
  stopRecordedLoomdCandidate
} from './activation/loomd-foreground-candidate-process'
export { putTransactionIncumbentBack } from './activation/loomd-transaction-incumbent'
export {
  readLoomdActivationRecord,
  readLoomdActivationRecordStrict,
  writeLoomdActivationRecord
} from './activation/loomd-activation-record-store'
export { recoverInterruptedLoomdActivation } from './activation/loomd-activation-recovery'
export { writeLoomdActivationTransaction } from './activation/loomd-activation-transaction-store'
export {
  createLoomdActivationTransaction,
  withLoomdActivationCandidateProcess,
  withLoomdActivationCandidateReady,
  withLoomdActivationIncumbentStopped,
  withLoomdActivationSnapshot
} from './activation/loomd-activation-transaction-transitions'
export {
  initLoomdHeldFenceTokenFile,
  LOOMD_HELD_FENCE_TOKENS_FILE_NAME
} from './activation/loomd-held-fence-tokens'
export { loomdSnapshotPath, recoverLoomdIncumbent } from './activation/loomd-incumbent-recovery'
export { LOOMD_SHUTDOWN_DEADLINE_MS } from '../loomd/host-lifecycle/managed-stop/loomd-stop-deadlines'
export { resolveLoomdSlotIdentity } from './activation/loomd-recovery-slot'
export { rollBackUnchangedLoomdActivation } from './activation/loomd-unchanged-state-rollback'
export { loomdSnapshotsRoot } from './host-state/loomd-snapshot-room'
export { execLoomdStateMutationOr } from './host-state/loomd-state-mutation-exec'
export {
  captureLoomdStateSnapshotCommand,
  loomdSnapshotDirName,
  parseLoomdSnapshotCapture
} from './host-state/loomd-state-snapshot'
export { loomdSnapshotFailureReason } from './host-state/loomd-state-snapshot-space'
export { createLocalLoomdHostTransport } from './install/loomd-local-host-transport'
export { readRemoteLoomdBuildHash } from './install/loomd-remote-build-hash'
export { gcOldLoomdVersions } from './install/loomd-remote-gc'
export { loomdRemoteBaseDir } from './install/loomd-remote-windows-node'
export { acquireProfileStateMaintenance } from '../persistence/profile-state/access/profile-state-access'
export { LOOMD_INSTALL_MODEL, remoteInstallVersionDirRegex } from './install/remote-install-model'
export { gcRemoteNodeRuntimeStore } from './install/remote-node-runtime-store-gc'
export {
  computeRemoteInstallDir,
  isRemoteInstallComplete
} from './install/remote-versioned-install'
export { getRemoteHostPlatform } from '../ssh/remote-host/ssh-remote-platform'
