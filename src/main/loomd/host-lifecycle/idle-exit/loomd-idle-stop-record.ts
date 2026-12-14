// Consume clean idle-stop evidence once; discard failed stops so later crashes cannot inherit it.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  LOOMD_IDLE_STOP_RECORD_FILENAME,
  LoomdIdleStopRecordSchema,
  type LoomdIdleStopRecord
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-idle-exit'
import type { LoomdIdleExitEvidence } from './loomd-idle-exit-monitor'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'

const RECORD_MAX_BYTES = 16 * 1024

export function loomdIdleStopRecordPath(userDataPath: string): string {
  return join(userDataPath, LOOMD_IDLE_STOP_RECORD_FILENAME)
}

export function writeLoomdIdleStopRecord(
  userDataPath: string,
  evidence: LoomdIdleExitEvidence,
  version: string
): void {
  const record: LoomdIdleStopRecord = {
    schemaVersion: 1,
    kind: 'loomd_idle_stop',
    pid: process.pid,
    version,
    quietSince: new Date(evidence.quietSince).toISOString(),
    stoppedAt: new Date(evidence.stoppedAt).toISOString(),
    idleTimeoutMs: evidence.timeoutMs
  }
  if (!writeDurableSecureJsonFile(loomdIdleStopRecordPath(userDataPath), record)) {
    throw new Error('loomd_idle_stop_record_permissions_unconfirmed')
  }
}

export function consumeLoomdIdleStopRecord(userDataPath: string): LoomdIdleStopRecord | null {
  const path = loomdIdleStopRecordPath(userDataPath)
  let record: LoomdIdleStopRecord | null = null
  try {
    const raw = readNodeFileSyncWithinLimit(path, RECORD_MAX_BYTES).buffer.toString('utf8')
    record = LoomdIdleStopRecordSchema.parse(JSON.parse(raw))
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return null
    }
    console.error('[loomd] ignoring an unreadable idle-stop record:', error)
  }
  rmSync(path, { force: true })
  return record
}

export function discardLoomdIdleStopRecord(userDataPath: string): void {
  rmSync(loomdIdleStopRecordPath(userDataPath), { force: true })
}
