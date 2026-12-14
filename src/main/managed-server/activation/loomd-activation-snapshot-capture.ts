/** Capture runs only after the incumbent's confirmed exit: a live SQLite WAL is not a backup boundary. */
import { execLoomdStateMutationOr } from '../host-state/loomd-state-mutation-exec'
import { loomdSnapshotsRoot } from '../host-state/loomd-snapshot-room'
import {
  captureLoomdStateSnapshotCommand,
  parseLoomdSnapshotCapture
} from '../host-state/loomd-state-snapshot'
import { loomdSnapshotFailureReason } from '../host-state/loomd-state-snapshot-space'
import { loomdRemoteBaseDir } from '../install/loomd-remote-windows-node'
import type { LoomdActivationRecord, LoomdStateSnapshot } from './loomd-activation-record'
import type { LoomdActivateTransaction } from './loomd-activation-transaction'
import { loomdSnapshotPath } from './loomd-incumbent-recovery'
import type { LoomdSlotOptions } from './loomd-recovery-slot'

export type LoomdActivationSnapshotCapture =
  | { state: 'captured' | 'empty'; snapshot: LoomdStateSnapshot | null }
  | { state: 'failed'; reason: string | null }

export async function captureLoomdActivationSnapshot(
  options: LoomdSlotOptions,
  transaction: Pick<LoomdActivateTransaction, 'snapshot' | 'candidateVersion' | 'startedAt'>,
  recordBefore: LoomdActivationRecord
): Promise<LoomdActivationSnapshotCapture> {
  const { dirName } = transaction.snapshot
  const output = await execLoomdStateMutationOr(
    options,
    captureLoomdStateSnapshotCommand(
      options.host,
      options.userDataDir,
      loomdSnapshotPath(options, dirName),
      loomdRemoteBaseDir(options.host, options.remoteHome),
      {
        snapshotsRoot: loomdSnapshotsRoot(options),
        keep: [dirName, ...(recordBefore.snapshot ? [recordBefore.snapshot.dirName] : [])]
      }
    ),
    'FAILED'
  )
  const state = parseLoomdSnapshotCapture(output)
  if (state === 'failed') {
    return { state, reason: loomdSnapshotFailureReason(output) }
  }
  return {
    state,
    snapshot:
      state === 'captured'
        ? {
            dirName,
            takenBeforeVersion: transaction.candidateVersion,
            readableByVersion: recordBefore.active,
            takenAt: transaction.startedAt
          }
        : null
  }
}
