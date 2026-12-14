// Unreadable activation records must fail closed; treating them as absent could overwrite a live install and its rollback target.
import type { LoomdHostTransport } from '../install/loomd-host-transport'
import { RELAY_REMOTE_DIR } from '../install/remote-install-root'
import {
  LOOMD_ACTIVATION_FILENAME,
  emptyLoomdActivationRecord,
  parseLoomdActivationRecord,
  parseLoomdActivationRecordStrict,
  serializeLoomdActivationRecord,
  type LoomdActivationReadResult,
  type LoomdActivationRecord
} from './loomd-activation-record'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  readBoundedLoomdRemoteRecord,
  writeAtomicLoomdRemoteRecord
} from '../install/loomd-remote-record-file'

const LOOMD_ACTIVATION_RECORD_MAX_BYTES = 64 * 1024

type ActivationRecordTarget = {
  conn: LoomdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  signal?: AbortSignal
}

export function loomdActivationPath(host: RemoteHostPlatform, remoteHome: string): string {
  return joinRemotePath(host, remoteHome, RELAY_REMOTE_DIR, LOOMD_ACTIVATION_FILENAME)
}

async function readActivationRecordState(
  options: ActivationRecordTarget
): Promise<LoomdActivationReadResult> {
  const read = await readBoundedLoomdRemoteRecord(
    options,
    loomdActivationPath(options.host, options.remoteHome),
    LOOMD_ACTIVATION_RECORD_MAX_BYTES
  )
  return read.state === 'absent' ? read : parseLoomdActivationRecord(read.raw)
}

export async function readLoomdActivationRecord(
  options: ActivationRecordTarget
): Promise<LoomdActivationRecord> {
  const parsed = await readActivationRecordState(options)
  if (parsed.state === 'ok') {
    return parsed.record
  }
  if (parsed.state === 'unreadable') {
    throw new Error(`Cannot read this host's loomd activation record: ${parsed.reason}`)
  }
  return emptyLoomdActivationRecord()
}

/** For a supervisor boot: only a missing file or an explicit null means nothing is active. */
export async function readLoomdActivationRecordStrict(
  options: ActivationRecordTarget
): Promise<LoomdActivationRecord> {
  const path = loomdActivationPath(options.host, options.remoteHome)
  const read = await readBoundedLoomdRemoteRecord(options, path, LOOMD_ACTIVATION_RECORD_MAX_BYTES)
  if (read.state === 'absent') {
    return emptyLoomdActivationRecord()
  }
  const parsed = parseLoomdActivationRecordStrict(read.raw)
  if (parsed.state !== 'ok') {
    throw new Error(
      `The activation record at ${path} is malformed (${parsed.state === 'absent' ? 'empty' : parsed.reason}).`
    )
  }
  return parsed.record
}

/** Refuse replacement of unreadable records, including schemas written by newer clients. */
export async function writeLoomdActivationRecord(
  options: ActivationRecordTarget,
  record: LoomdActivationRecord
): Promise<void> {
  const existing = await readActivationRecordState(options)
  if (existing.state === 'unreadable') {
    throw new Error(`Refusing to overwrite this host's loomd activation record: ${existing.reason}`)
  }
  await writeAtomicLoomdRemoteRecord(
    options,
    loomdActivationPath(options.host, options.remoteHome),
    serializeLoomdActivationRecord(record)
  )
}
