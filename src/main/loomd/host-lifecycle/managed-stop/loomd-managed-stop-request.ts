import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import {
  LOOMD_MANAGED_STOP_REQUEST_MAX_BYTES,
  LOOMD_MANAGED_STOP_REQUEST_PREFIX,
  LoomdManagedStopRequestSchema,
  type LoomdManagedStopContext,
  type LoomdManagedStopInstance,
  type LoomdManagedStopRequest
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'
import {
  readLoomdInstanceLockRecord,
  type LoomdLockRecord
} from '../../instance-lock/loomd-instance-lock-record'

/** Nonce-scoped paths prevent requests from addressing a previous instance. */
export function loomdManagedStopRequestPath(instance: LoomdManagedStopInstance): string {
  const digest = createHash('sha256').update(instance.nonce).digest('hex')
  return join(dirname(instance.lockPath), `${LOOMD_MANAGED_STOP_REQUEST_PREFIX}.${digest}`)
}

export function readLoomdManagedStopRequest(path: string): LoomdManagedStopRequest {
  if (!lstatSync(path).isFile()) {
    throw new Error('loomd_managed_stop_request_not_regular_file')
  }
  const { buffer } = readNodeFileSyncWithinLimit(path, LOOMD_MANAGED_STOP_REQUEST_MAX_BYTES)
  return LoomdManagedStopRequestSchema.parse(JSON.parse(buffer.toString('utf8')))
}

function sameLoomdManagedStopInstance(
  left: LoomdManagedStopInstance,
  right: Pick<LoomdManagedStopInstance, 'pid' | 'startedAtMs' | 'nonce'>
): boolean {
  return (
    left.pid === right.pid && left.startedAtMs === right.startedAtMs && left.nonce === right.nonce
  )
}

export function loomdInstanceLockNames(instance: LoomdManagedStopInstance): boolean {
  return readLoomdInstanceLockNaming(instance) !== null
}

export function readLoomdInstanceLockNaming(
  instance: LoomdManagedStopInstance
): LoomdLockRecord | null {
  if (!lstatSync(instance.lockPath).isFile()) {
    return null
  }
  const record = readLoomdInstanceLockRecord(instance.lockPath)
  return record !== null && sameLoomdManagedStopInstance(instance, record) ? record : null
}

export function validateLoomdManagedStopRequest(
  context: LoomdManagedStopContext,
  requestPath: string
): LoomdManagedStopRequest {
  const request = readLoomdManagedStopRequest(requestPath)
  if (
    request.version !== context.version ||
    request.runtimeId !== context.runtimeId ||
    // Windows clients and servers may use different separators for the same lock.
    resolve(request.instance.lockPath) !== resolve(context.instance.lockPath) ||
    !sameLoomdManagedStopInstance(request.instance, context.instance)
  ) {
    throw new Error('loomd_managed_stop_request_identity_mismatch')
  }
  if (!loomdInstanceLockNames(context.instance)) {
    throw new Error('loomd_managed_stop_instance_lock_changed')
  }
  return request
}
