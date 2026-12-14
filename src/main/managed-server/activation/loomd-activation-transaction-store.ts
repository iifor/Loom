import {
  loomdActivationTransactionPath,
  parseLoomdActivationTransaction,
  serializeLoomdActivationTransaction,
  type LoomdActivationTransaction
} from './loomd-activation-transaction'
import {
  readBoundedLoomdRemoteRecord,
  writeAtomicLoomdRemoteRecord
} from '../install/loomd-remote-record-file'
import type { LoomdRemoteExecTarget } from '../install/loomd-remote-runtime-control'
import { currentLoomdFence } from './loomd-activation-fence-scope'

const LOOMD_ACTIVATION_TRANSACTION_MAX_BYTES = 64 * 1024

type LoomdActivationTransactionStoreOptions = LoomdRemoteExecTarget & { remoteHome: string }

/** Only verified absence returns null; unreadable journals retain the fence. */
export async function readLoomdActivationTransaction(
  options: LoomdActivationTransactionStoreOptions
): Promise<LoomdActivationTransaction | null> {
  const read = await readBoundedLoomdRemoteRecord(
    options,
    loomdActivationTransactionPath(options.host, options.remoteHome),
    LOOMD_ACTIVATION_TRANSACTION_MAX_BYTES
  )
  const parsed = parseLoomdActivationTransaction(read.state === 'present' ? read.raw : null)
  if (parsed.state === 'unreadable') {
    throw new Error(`Cannot read this host's loomd activation transaction: ${parsed.reason}`)
  }
  return parsed.state === 'ok' ? parsed.transaction : null
}

/** Stamp each write with its fence generation so release cannot delete another holder's journal. */
export function writeLoomdActivationTransaction(
  options: LoomdActivationTransactionStoreOptions,
  transaction: LoomdActivationTransaction
): Promise<void> {
  const fenceToken = currentLoomdFence()?.token
  return writeAtomicLoomdRemoteRecord(
    options,
    loomdActivationTransactionPath(options.host, options.remoteHome),
    serializeLoomdActivationTransaction(fenceToken ? { ...transaction, fenceToken } : transaction)
  )
}
