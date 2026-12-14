// Readiness and instance-lock records must agree before the slot's own build requests a stop.
import { randomUUID } from 'node:crypto'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  selectLoomdSlotEntryCommand,
  selectLoomdSlotRuntimeCommand
} from '../install/loomd-remote-runtime'
import { readWindowsLoomdSlotEntry } from '../install/loomd-remote-launch-windows'
import {
  parseLoomdReadinessWaitOutput,
  readLoomdReadinessNowCommand
} from '../install/loomd-remote-readiness-wait'
import { execLoomdRemote } from '../install/loomd-remote-runtime-control'
import { readBoundedLoomdRemoteRecord } from '../install/loomd-remote-record-file'
import { loomdSlotDir, type LoomdSlotOptions } from '../activation/loomd-recovery-slot'
import { isWindowsRemoteHost, joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import {
  loomdWindowsNodeCommandLine,
  loomdWindowsSlotOpCommand,
  readLoomdWindowsEncodedAnswer
} from '../install/loomd-remote-windows-node'
import { LOOMD_WINDOWS_RUNTIME_MARKER } from '../host-state/loomd-windows-host-script'
import { LOOMD_LOCK_FILE_NAME } from '../../loomd/instance-lock/loomd-instance-lock'
import { parseLoomdInstanceLockRecord } from '../../loomd/instance-lock/loomd-instance-lock-record'
import {
  LOOMD_CANCEL_MANAGED_STOP_FLAG,
  LOOMD_COMPLETE_MANAGED_STOP_FLAG,
  LOOMD_MANAGED_STOP_REQUEST_FILE_FLAG,
  LOOMD_STOP_REQUESTS_CAPABILITY,
  LoomdManagedStopCancellationSchema,
  LoomdManagedStopCompletionSchema,
  type LoomdManagedStopCancellation,
  type LoomdManagedStopCompletion,
  type LoomdManagedStopContext,
  type LoomdManagedStopRequest
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'

const LOCK_RECORD_MAX_BYTES = 64 * 1024

export class LoomdManagedStopDispatchExpiredError extends Error {
  constructor() {
    super('The admission fence went stale before the stop could be sent. Loomd keeps serving.')
  }
}

export function createLoomdManagedStopRequest(
  context: LoomdManagedStopContext,
  transactionId: string,
  admissionDeadline?: number
): LoomdManagedStopRequest {
  const request = { ...context, transactionId, retireIdleDaemon: true as const }
  return admissionDeadline === undefined
    ? { ...request, schemaVersion: 1 }
    : { ...request, schemaVersion: 2, admissionDeadline }
}

export type LoomdManagedStopTarget =
  | { state: 'ready'; context: LoomdManagedStopContext; fencedManagedStop: boolean }
  | { state: 'refused'; verdict: 'unverifiable'; code: string; reason: string }

function refused(code: string, reason: string): LoomdManagedStopTarget {
  return { state: 'refused', verdict: 'unverifiable', code, reason }
}

export async function readRemoteLoomdManagedStopTarget(
  options: LoomdSlotOptions,
  version: string
): Promise<LoomdManagedStopTarget> {
  const slotDir = loomdSlotDir(options, version)
  const readiness = parseLoomdReadinessWaitOutput(
    options.host,
    await execLoomdRemote(options, readLoomdReadinessNowCommand(options.host, slotDir))
  )
  if (readiness.state !== 'ready' || !readiness.readiness.health) {
    return refused(
      'loomd_managed_stop_readiness_unverifiable',
      `loomd ${version} has no readable readiness record, so the running instance is unknown.`
    )
  }
  const { health, runtimeId } = readiness.readiness
  if (health.stopRequests !== LOOMD_STOP_REQUESTS_CAPABILITY) {
    return refused(
      'loomd_managed_stop_unsupported',
      `loomd ${version} predates managed stop requests; it can only be stopped by signal.`
    )
  }
  const lockPath = joinRemotePath(options.host, options.userDataDir, LOOMD_LOCK_FILE_NAME)
  const lockRead = await readBoundedLoomdRemoteRecord(options, lockPath, LOCK_RECORD_MAX_BYTES)
  const lock = lockRead.state === 'present' ? parseLoomdInstanceLockRecord(lockRead.raw) : null
  if (!lock || lock.pid !== health.pid || !runtimeId) {
    return refused(
      'loomd_managed_stop_instance_unverifiable',
      `The instance lock does not name the loomd ${version} that published readiness.`
    )
  }
  return {
    state: 'ready',
    fencedManagedStop: health.fencedManagedStop === true,
    context: {
      version,
      runtimeId,
      instance: {
        pid: lock.pid,
        startedAtMs: lock.startedAtMs,
        // Newer slots use boot/start ticks to avoid wall-clock drift; older readers drop them.
        ...(lock.linuxStartTicks && lock.bootId
          ? { linuxStartTicks: lock.linuxStartTicks, bootId: lock.bootId }
          : {}),
        nonce: lock.nonce,
        lockPath
      }
    }
  }
}

export async function completeRemoteLoomdManagedStop(
  options: LoomdSlotOptions,
  request: LoomdManagedStopRequest,
  stillFenced?: () => boolean
): Promise<LoomdManagedStopCompletion> {
  const beforeDispatch =
    stillFenced &&
    (() => {
      if (!stillFenced()) {
        throw new LoomdManagedStopDispatchExpiredError()
      }
    })
  return LoomdManagedStopCompletionSchema.parse(
    await runSlotCommand(options, request, LOOMD_COMPLETE_MANAGED_STOP_FLAG, beforeDispatch)
  )
}

export async function cancelRemoteLoomdManagedStop(
  options: LoomdSlotOptions,
  request: LoomdManagedStopRequest
): Promise<LoomdManagedStopCancellation> {
  return LoomdManagedStopCancellationSchema.parse(
    await runSlotCommand(options, request, LOOMD_CANCEL_MANAGED_STOP_FLAG)
  )
}

// The slot's own build owns its stop-request format.
async function runSlotCommand(
  options: LoomdSlotOptions,
  request: LoomdManagedStopRequest,
  flag: string,
  beforeDispatch?: () => void
): Promise<unknown> {
  const slotDir = loomdSlotDir(options, request.version)
  const output = isWindowsRemoteHost(options.host)
    ? await runWindowsSlotCommand(options, slotDir, request, flag, beforeDispatch)
    : await execLoomdRemote(
        options,
        `${selectLoomdSlotRuntimeCommand(options.host, slotDir, options.nodePath)} && ` +
          `${selectLoomdSlotEntryCommand(options.host, slotDir)}; ` +
          `unset BUN_BE_BUN BUN_OPTIONS; ` +
          `"$loomd_runtime" \${loomd_entry:+"$loomd_entry"} ${flag} ${quotePosixShell(JSON.stringify(request))}`,
        options.signal,
        beforeDispatch
      )
  const line = output
    .trim()
    .split('\n')
    .findLast((candidate) => candidate.trim().startsWith('{'))
  if (!line) {
    throw new Error('loomd managed stop command returned no verifiable answer')
  }
  const parsed: unknown = JSON.parse(line)
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('loomd managed stop command returned no verifiable answer')
  }
  if (!('transactionId' in parsed) || parsed.transactionId !== request.transactionId) {
    throw new Error('loomd managed stop command answered another transaction')
  }
  if (
    request.schemaVersion === 2 &&
    (!('schemaVersion' in parsed) ||
      parsed.schemaVersion !== 2 ||
      !('admissionDeadline' in parsed) ||
      parsed.admissionDeadline !== request.admissionDeadline)
  ) {
    throw new Error('loomd managed stop command did not confirm the admission deadline')
  }
  if (
    request.schemaVersion === 2 &&
    flag === LOOMD_CANCEL_MANAGED_STOP_FLAG &&
    (!('outcome' in parsed) || (parsed.outcome !== 'canceled' && parsed.outcome !== 'dispatched'))
  ) {
    throw new Error('loomd managed stop command did not confirm the stop decision')
  }
  return parsed
}

// Stage JSON on Windows to avoid two command-line quoting layers.
async function runWindowsSlotCommand(
  options: LoomdSlotOptions,
  slotDir: string,
  request: LoomdManagedStopRequest,
  flag: string,
  beforeDispatch?: () => void
): Promise<string> {
  const slotAnswer = await execLoomdRemote(
    options,
    loomdWindowsSlotOpCommand(options.host, slotDir, 'slot-runtime', [slotDir])
  )
  const runtime = readLoomdWindowsEncodedAnswer(slotAnswer, LOOMD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this loomd slot needs.')
  }
  const entry = readWindowsLoomdSlotEntry(slotAnswer, options.host, slotDir)
  const staged = joinRemotePath(options.host, slotDir, `.loomd-stop-command-${randomUUID()}.json`)
  let removeStaged = true
  try {
    await options.conn.writeFile(staged, JSON.stringify(request), {
      hostPlatform: options.host,
      signal: options.signal
    })
    return await execLoomdRemote(
      options,
      loomdWindowsNodeCommandLine(runtime, [
        ...(entry ? [entry] : []),
        flag,
        LOOMD_MANAGED_STOP_REQUEST_FILE_FLAG,
        staged
      ]),
      options.signal,
      beforeDispatch
    )
  } catch (error) {
    // Unconfirmed commands may still be reading the staged request.
    removeStaged = !isUnconfirmedSshCommandTermination(error)
    throw error
  } finally {
    if (removeStaged) {
      await execLoomdRemote(
        options,
        loomdWindowsSlotOpCommand(options.host, slotDir, 'remove-file', [staged])
      ).catch(() => {})
    }
  }
}
