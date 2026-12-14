// Request shutdown without signaling; only kernel identity, owner change or PID absence proves exit.
import { setTimeout as delay } from 'node:timers/promises'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  LoomdManagedStopRequestSchema,
  loomdManagedStopRequestKey,
  type LoomdManagedStopInstance,
  type LoomdManagedStopRequest,
  type LoomdManagedStopVerdict
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'
import {
  compareLoomdProcessIdentity,
  recordedLoomdProcessIncarnation,
  type LoomdProcessIdentityReaders,
  type LoomdRecordedIdentity
} from '../../instance-lock/loomd-process-start-time'
import { getPsProcessIdentityAsync } from '../../../daemon/endpoint/identity/daemon-process-identity-query'
import {
  hasErrorCode,
  inspectProcessSignal
} from '../../../daemon/endpoint/identity/daemon-process-inspection'
import { persistLoomdCompletedStopReceipt } from './loomd-completed-stop-receipt'
import { readLoomdManagedStopDecision } from './loomd-managed-stop-decision'
import { withdrawLoomdManagedStopRequest } from './loomd-managed-stop-cancellation'
import {
  loomdInstanceLockNames,
  loomdManagedStopRequestPath,
  readLoomdInstanceLockNaming,
  readLoomdManagedStopRequest
} from './loomd-managed-stop-request'
import {
  LOOMD_STOP_COMPLETION_POLL_ATTEMPTS,
  LOOMD_STOP_COMPLETION_POLL_MS
} from './loomd-stop-deadlines'

type LoomdProcessProbe = (pid: number) => 'alive' | 'missing' | 'unverifiable'

export type LoomdManagedStopCompletionOptions = LoomdProcessIdentityReaders & {
  probeProcess?: LoomdProcessProbe
  sleep?: () => Promise<void>
  attempts?: number
  now?: () => Date
}

function defaultProbe(pid: number): ReturnType<LoomdProcessProbe> {
  const signal = inspectProcessSignal(pid)
  // EPERM proves some process holds the PID; it cannot prove ours exited.
  return signal === 'occupied' ? 'alive' : signal === 'missing' ? 'missing' : 'unverifiable'
}

async function observeInstance(
  instance: LoomdManagedStopInstance,
  recorded: LoomdRecordedIdentity,
  options: LoomdManagedStopCompletionOptions
): Promise<LoomdManagedStopVerdict> {
  const probe = (options.probeProcess ?? defaultProbe)(instance.pid)
  if (probe !== 'alive') {
    return probe === 'missing' ? 'exited' : 'unverifiable'
  }
  // macOS reads start time by forking setuid ps: run it async so polls never block this loop.
  // Linux procfs, Windows kernel reads and recorded incarnations stay with the sync readers.
  const startedAtMs =
    process.platform !== 'darwin' ||
    options.startedAtMs ||
    recordedLoomdProcessIncarnation(recorded)
      ? undefined
      : ((await getPsProcessIdentityAsync(instance.pid))?.startedAtMs ?? null)
  // Wall-clock drift alone cannot prove PID reuse.
  const identity = compareLoomdProcessIdentity(
    instance.pid,
    recorded,
    startedAtMs === undefined ? options : { ...options, startedAtMs: () => startedAtMs }
  )
  return identity === 'differs' ? 'exited' : identity === 'unproven' ? 'unverifiable' : 'live'
}

/** Recover incarnation data from the lock for older clients that omit it. */
function recordedIdentity(instance: LoomdManagedStopInstance): LoomdRecordedIdentity {
  if (recordedLoomdProcessIncarnation(instance)) {
    return instance
  }
  let record: LoomdRecordedIdentity | null = null
  try {
    record = readLoomdInstanceLockNaming(instance)
  } catch {
    return instance
  }
  if (!record) {
    return instance
  }
  return { ...instance, ...recordedLoomdProcessIncarnation(record), identity: record.identity }
}

export async function completeLoomdManagedStop(
  input: LoomdManagedStopRequest,
  options: LoomdManagedStopCompletionOptions = {}
): Promise<LoomdManagedStopVerdict> {
  const request = LoomdManagedStopRequestSchema.parse(input)
  const attempts = options.attempts ?? LOOMD_STOP_COMPLETION_POLL_ATTEMPTS
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 240) {
    throw new Error('loomd_managed_stop_invalid_attempts')
  }
  const completed = (): 'exited' => {
    persistLoomdCompletedStopReceipt(request, (options.now ?? (() => new Date()))())
    return 'exited'
  }
  const recorded = recordedIdentity(request.instance)
  let verdict = await observeInstance(request.instance, recorded, options)
  if (verdict !== 'live') {
    return verdict === 'exited' ? completed() : verdict
  }
  if (!lockStillNamesInstance(request.instance)) {
    // A live process that relinquished its lock is no longer ours to address.
    return 'unverifiable'
  }
  if (readLoomdManagedStopDecision(request) === 'canceled') {
    return 'live'
  }
  const requestPath = loomdManagedStopRequestPath(request.instance)
  if (!existingRequestMatches(requestPath, request)) {
    return 'unverifiable'
  }
  if (!writeDurableSecureJsonFile(requestPath, request)) {
    throw new Error('loomd_managed_stop_request_permissions_unconfirmed')
  }
  // A cancel between the first check and write had no request file to remove.
  if (readLoomdManagedStopDecision(request) === 'canceled') {
    withdrawLoomdManagedStopRequest(request)
    return 'live'
  }
  for (let attempt = 0; attempt < attempts; attempt++) {
    await (options.sleep ?? (() => delay(LOOMD_STOP_COMPLETION_POLL_MS)))()
    verdict = await observeInstance(request.instance, recorded, options)
    if (verdict !== 'live') {
      return verdict === 'exited' ? completed() : verdict
    }
  }
  return 'live'
}

function lockStillNamesInstance(instance: LoomdManagedStopInstance): boolean {
  try {
    return loomdInstanceLockNames(instance)
  } catch {
    return false
  }
}

function existingRequestMatches(path: string, request: LoomdManagedStopRequest): boolean {
  try {
    return (
      loomdManagedStopRequestKey(readLoomdManagedStopRequest(path)) ===
      loomdManagedStopRequestKey(request)
    )
  } catch (error) {
    return hasErrorCode(error, 'ENOENT')
  }
}
