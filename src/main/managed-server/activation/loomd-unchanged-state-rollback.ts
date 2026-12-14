/** Unchanged state makes restoring the snapshot a no-op, so rollback is one atomic record write. Any doubt keeps record and snapshot. */
import { execLoomdRemote } from '../install/loomd-remote-runtime-control'
import { loomdRemoteBaseDir } from '../install/loomd-remote-windows-node'
import {
  compareLoomdStateSnapshotCommand,
  loomdSnapshotIsUnchanged
} from '../host-state/loomd-state-snapshot'
import { LOOMD_RECOVERY_CHANGED_STATE_CODE } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import { errorMessage } from '../../../shared/errors/error-message'
import { withLoomdActivationLock } from './loomd-activation-lock'
import { withRolledBackVersion, type LoomdActivationRecord } from './loomd-activation-record'
import {
  readLoomdActivationRecordStrict,
  writeLoomdActivationRecord
} from './loomd-activation-record-store'
import { readLoomdActivationTransaction } from './loomd-activation-transaction-store'
import {
  initialLoomdActivationAdmissionCommand,
  parseInitialLoomdActivationAdmission
} from './loomd-initial-activation-admission'
import { loomdSnapshotPath } from './loomd-incumbent-recovery'
import type { LoomdSlotOptions } from './loomd-recovery-slot'

export type LoomdUnchangedStateRollback =
  | { outcome: 'rolled-back'; record: LoomdActivationRecord }
  /** `retry` marks a refusal another run or a later boot may clear by itself. */
  | { outcome: 'refused'; code: string; retry: boolean; reason: string }

export async function rollBackUnchangedLoomdActivation(
  options: LoomdSlotOptions,
  input: {
    /** The unusable active slot; a record that moved on is not this caller's to roll back. */
    activeVersion: string
    /** Proves the exact predecessor and names a slot dir whose runtime can run the owner probe. */
    provePredecessor: (
      record: LoomdActivationRecord
    ) => Promise<{ runtimeDir: string } | { refusal: string }>
    now?: () => Date
  }
): Promise<LoomdUnchangedStateRollback> {
  const refuse = (code: string, reason: string, retry = false): LoomdUnchangedStateRollback => ({
    outcome: 'refused',
    code,
    retry,
    reason
  })
  try {
    return await withLoomdActivationLock<LoomdUnchangedStateRollback>(
      options,
      async () => {
        if (await readLoomdActivationTransaction(options)) {
          return refuse(
            'loomd_boot_rollback_transaction_pending',
            'An interrupted activation must be reconciled first.',
            true
          )
        }
        const record = await readLoomdActivationRecordStrict(options)
        if (record.active !== input.activeVersion) {
          return refuse(
            'loomd_boot_rollback_record_changed',
            'Another run changed the activation record.',
            true
          )
        }
        if (!record.snapshot) {
          return refuse(
            'loomd_boot_rollback_snapshot_missing',
            'The activation record names no pre-activation snapshot.'
          )
        }
        const predecessor = await input.provePredecessor(record)
        if ('refusal' in predecessor) {
          return refuse('loomd_boot_rollback_no_safe_predecessor', predecessor.refusal)
        }
        const owner = parseInitialLoomdActivationAdmission(
          await execLoomdRemote(
            options,
            initialLoomdActivationAdmissionCommand(
              options.host,
              options.userDataDir,
              predecessor.runtimeDir,
              options.nodePath
            )
          )
        )
        if (owner.decision !== 'proceed') {
          return refuse(owner.code, owner.reason, true)
        }
        const snapshotDir = loomdSnapshotPath(options, record.snapshot.dirName)
        const comparison = await execLoomdRemote(
          options,
          compareLoomdStateSnapshotCommand(
            options.host,
            options.userDataDir,
            snapshotDir,
            loomdRemoteBaseDir(options.host, options.remoteHome)
          )
        ).catch(() => '')
        if (!loomdSnapshotIsUnchanged(comparison)) {
          return refuse(
            LOOMD_RECOVERY_CHANGED_STATE_CODE,
            `Profile state changed since the snapshot at ${snapshotDir} (or the comparison ` +
              'could not be made), so the previous build was not started against it. The ' +
              'snapshot is retained.'
          )
        }
        const rolledBack = withRolledBackVersion(record, (input.now ?? (() => new Date()))())
        await writeLoomdActivationRecord(options, rolledBack)
        return { outcome: 'rolled-back', record: rolledBack }
      },
      () =>
        refuse('loomd_boot_rollback_fence_held', 'Another run holds the activation fence.', true)
    )
  } catch (error) {
    return refuse(
      'loomd_boot_rollback_unverifiable',
      `The rollback preconditions could not be verified: ${errorMessage(error)}`
    )
  }
}
