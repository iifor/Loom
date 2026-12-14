import { LOOMD_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/loomd-distribution/loomd-profile-preflight'
import {
  loomdLaunchCommand,
  parseLoomdReadinessOutput,
  type LoomdLaunchSpec,
  type LoomdReadinessParse
} from './loomd-remote-launch'
import {
  hasWindowsLoomdLaunchReport,
  readWindowsLoomdLaunchReport,
  readWindowsLoomdSlotRuntime,
  readWindowsLoomdSlotEntry,
  windowsLoomdLaunchCommand,
  windowsLoomdLaunchRuntimeCommand
} from './loomd-remote-launch-windows'
import {
  LOOMD_READINESS_WAIT_MAX_SECONDS,
  loomdLaunchExitedDuringWait,
  loomdReadinessWaitCommand,
  parseLoomdReadinessWaitOutput
} from './loomd-remote-readiness-wait'
import type { LoomdHostTransport } from './loomd-host-transport'
import { errorMessage } from '../../../shared/errors/error-message'
import {
  execCommand,
  isSshCommandExitError,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import {
  currentLoomdFence,
  isLoomdFenceLost,
  LoomdFenceLostError,
  posixLoomdFenceGuard
} from '../activation/loomd-activation-fence-scope'
import { loomdWindowsHomeOpCommand } from './loomd-remote-windows-node'
import { LOOMD_WINDOWS_FENCE_ARG } from '../host-state/loomd-windows-host-fence-ops'
import {
  isWindowsRemoteHost,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

// Pause even after early host answers to avoid a tight retry loop.
const READINESS_RETRY_PAUSE_MS = 1_000

export type LoomdRemoteExecTarget = {
  conn: LoomdHostTransport
  host: RemoteHostPlatform
  signal?: AbortSignal
  /** Locates the runtime store for host-record scripts; required on Windows, unused elsewhere. */
  remoteHome?: string
}

/** A held activation fence must still name this run before any host step. */
export async function execLoomdRemote(
  target: LoomdRemoteExecTarget,
  command: string,
  signal = target.signal,
  beforeDispatch?: () => void
): Promise<string> {
  const fence = currentLoomdFence()
  const run = (line: string): Promise<string> =>
    execCommand(target.conn, line, {
      wrapCommand: target.host.commandDialect !== 'powershell',
      signal
    })
  try {
    if (!fence) {
      beforeDispatch?.()
      return await run(command)
    }
    if (!isWindowsRemoteHost(target.host)) {
      beforeDispatch?.()
      return await run(`${posixLoomdFenceGuard(fence)} ${command}`)
    }
    // Host ops check ownership internally; other commands need a preceding check.
    if (!command.includes(LOOMD_WINDOWS_FENCE_ARG) && target.remoteHome) {
      await run(loomdWindowsHomeOpCommand(target.host, target.remoteHome, 'fence-check', []))
    }
    beforeDispatch?.()
    return await run(command)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    throw isLoomdFenceLost(error) ? new LoomdFenceLostError() : error
  }
}

/** Only confirmed failures use fallback; unconfirmed failures and lost fences propagate. */
export function execLoomdRemoteOr(
  target: LoomdRemoteExecTarget,
  command: string,
  fallback = ''
): Promise<string> {
  return execLoomdRemote(target, command).catch((error: unknown) => {
    if (isUnconfirmedSshCommandTermination(error) || error instanceof LoomdFenceLostError) {
      throw error
    }
    return fallback
  })
}

/** Recovery paths must finish even when the request that started them was cancelled. */
export function withoutAbortSignal<T extends { signal?: AbortSignal }>(
  options: T
): Omit<T, 'signal'> {
  const { signal: _signal, ...rest } = options
  return rest
}

export async function launchLoomdAndAwaitReadiness(
  target: LoomdRemoteExecTarget & {
    readinessTimeoutMs?: number
    sleep?: (ms: number) => Promise<void>
  },
  spec: LoomdLaunchSpec
): Promise<LoomdReadinessParse> {
  if (isWindowsRemoteHost(target.host)) {
    const slotAnswer = await execLoomdRemote(
      target,
      windowsLoomdLaunchRuntimeCommand(target.host, spec.remoteInstallDir)
    )
    const slotRuntime = readWindowsLoomdSlotRuntime(slotAnswer)
    const slotEntry = readWindowsLoomdSlotEntry(slotAnswer, target.host, spec.remoteInstallDir)
    readWindowsLoomdLaunchReport(
      await windowsLaunchReportOutput(
        target,
        windowsLoomdLaunchCommand(target.host, spec, slotRuntime, slotEntry)
      )
    )
  } else {
    await execLoomdRemote(
      target,
      loomdLaunchCommand(
        target.host,
        spec,
        target.conn.loomdLaunchDetach ?? 'nohup',
        (await target.conn.loomdLaunchEnv?.({ fullVersion: spec.fullVersion })) ?? []
      )
    )
  }
  const deadline = Date.now() + (target.readinessTimeoutMs ?? LOOMD_STARTUP_READINESS_TIMEOUT_MS)
  const sleep = target.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  let last = parseLoomdReadinessOutput('')
  let lastWaitError: unknown
  // Always read once, even if client scheduling outlasted the deadline.
  for (let first = true; first || Date.now() < deadline; first = false) {
    target.signal?.throwIfAborted()
    const waitSeconds = Math.min(
      LOOMD_READINESS_WAIT_MAX_SECONDS,
      Math.ceil((deadline - Date.now()) / 1000)
    )
    let output: string
    try {
      output = await execLoomdRemote(
        target,
        loomdReadinessWaitCommand(target.host, spec.remoteInstallDir, waitSeconds)
      )
    } catch (error) {
      if (
        (error instanceof Error && error.name === 'AbortError') ||
        isUnconfirmedSshCommandTermination(error) ||
        error instanceof LoomdFenceLostError
      ) {
        throw error
      }
      // Failed reads do not prove launch failure; stopping here could kill a healthy candidate.
      lastWaitError = error
      console.warn(`[loomd] readiness wait failed; retrying: ${errorMessage(error)}`)
      await sleep(READINESS_RETRY_PAUSE_MS)
      continue
    }
    target.signal?.throwIfAborted()
    lastWaitError = undefined
    last = parseLoomdReadinessWaitOutput(target.host, output)
    // An exited launch answers as the deadline would, so callers attach the same log tail.
    if (last.state !== 'pending' || loomdLaunchExitedDuringWait(target.host, output)) {
      return last
    }
    await sleep(READINESS_RETRY_PAUSE_MS)
  }
  if (lastWaitError !== undefined) {
    throw lastWaitError
  }
  return last
}

/** The launcher writes its report before exiting nonzero, so a failed launch still names its cause. */
async function windowsLaunchReportOutput(
  target: LoomdRemoteExecTarget,
  command: string
): Promise<string> {
  try {
    return await execLoomdRemote(target, command)
  } catch (error) {
    // Without a report the command error carries the better diagnostic.
    if (isSshCommandExitError(error) && hasWindowsLoomdLaunchReport(error.stdout)) {
      return error.stdout
    }
    throw error
  }
}
