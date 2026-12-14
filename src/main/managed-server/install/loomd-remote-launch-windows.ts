// Win32-OpenSSH kills session jobs; require native breakaway without WMI/PowerShell, then record PID plus creation time.
import {
  LOOMD_WINDOWS_BREAKAWAY_CONTRACT,
  parseWindowsBreakawayLaunchReport,
  WINDOWS_BREAKAWAY_ENV_FLAG,
  WINDOWS_BREAKAWAY_LAUNCH_FLAG,
  WINDOWS_BREAKAWAY_PROCESS_FILE_FLAG,
  WINDOWS_BREAKAWAY_STDERR_FLAG,
  WINDOWS_BREAKAWAY_STDERR_KEEP_PREVIOUS_FLAG,
  WINDOWS_BREAKAWAY_STDOUT_FLAG
} from '../../../shared/remote-runtime/loomd-lifecycle/windows-breakaway-launch'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  loomdWindowsNodeCommandLine,
  loomdWindowsSlotOpCommand,
  readLoomdWindowsEncodedAnswer
} from './loomd-remote-windows-node'
import {
  LOOMD_WINDOWS_ENTRY_MARKER,
  LOOMD_WINDOWS_RUNTIME_MARKER
} from '../host-state/loomd-windows-host-script'
import {
  LOOMD_LOG_FILENAME,
  LOOMD_READINESS_FILENAME,
  LOOMD_WINDOWS_PROCESS_FILENAME
} from './loomd-remote-host-support'
import { loomdManagedLaunchEnv, type LoomdLaunchSpec } from './loomd-remote-launch'
import { LOOMD_WINDOWS_LAUNCH_REFUSED_CODE } from '../../loomd/diagnostics/loomd-host-unavailable'

export class LoomdWindowsLaunchRefusedError extends Error {
  readonly code = LOOMD_WINDOWS_LAUNCH_REFUSED_CODE
  constructor(reason: string) {
    super(
      `The Windows host refused to start loomd outside the SSH session (${reason}). loomd needs ` +
        'a job that allows breakaway and a slot with the process-tree launcher; it never falls ' +
        'back to WMI.'
    )
    this.name = 'LoomdWindowsLaunchRefusedError'
  }
}

/** The launcher reported that it could not start loomd. */
export class LoomdWindowsLaunchFailedError extends Error {
  constructor(detail: string) {
    super(`loomd's Windows launcher did not start the candidate: ${detail}.`)
    this.name = 'LoomdWindowsLaunchFailedError'
  }
}

/** Resolve pinned slot runtime and remove stale instance-stop intent before launch. */
export function windowsLoomdLaunchRuntimeCommand(
  host: RemoteHostPlatform,
  slotDir: string
): string {
  return loomdWindowsSlotOpCommand(host, slotDir, 'slot-runtime', [slotDir, 'clear-stop-request'])
}

export function readWindowsLoomdSlotRuntime(output: string): string {
  const runtime = readLoomdWindowsEncodedAnswer(output, LOOMD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this loomd slot needs.')
  }
  return runtime
}

/** Older host scripts omit entry, implying the legacy single-file launcher. */
export function readWindowsLoomdSlotEntry(
  output: string,
  host: RemoteHostPlatform,
  slotDir: string
): string {
  return (
    readLoomdWindowsEncodedAnswer(output, LOOMD_WINDOWS_ENTRY_MARKER) ??
    joinRemotePath(host, slotDir, 'loomd.js')
  )
}

export function windowsLoomdLaunchCommand(
  host: RemoteHostPlatform,
  spec: LoomdLaunchSpec,
  slotRuntime: string,
  slotEntry = joinRemotePath(host, spec.remoteInstallDir, 'loomd.js')
): string {
  const dir = spec.remoteInstallDir
  return loomdWindowsNodeCommandLine(slotRuntime, [
    ...(slotEntry ? [slotEntry] : []),
    WINDOWS_BREAKAWAY_LAUNCH_FLAG,
    // CREATE_ALWAYS removes stale readiness before the launcher returns.
    WINDOWS_BREAKAWAY_STDOUT_FLAG,
    joinRemotePath(host, dir, LOOMD_READINESS_FILENAME),
    WINDOWS_BREAKAWAY_STDERR_FLAG,
    joinRemotePath(host, dir, LOOMD_LOG_FILENAME),
    // Preserve previous stderr for crash diagnosis across restart.
    WINDOWS_BREAKAWAY_STDERR_KEEP_PREVIOUS_FLAG,
    WINDOWS_BREAKAWAY_PROCESS_FILE_FLAG,
    joinRemotePath(host, dir, LOOMD_WINDOWS_PROCESS_FILENAME),
    WINDOWS_BREAKAWAY_ENV_FLAG,
    `LOOM_VERSION=${spec.fullVersion}`,
    WINDOWS_BREAKAWAY_ENV_FLAG,
    `LOOM_USER_DATA=${spec.userDataDir}`,
    ...loomdManagedLaunchEnv(spec).flatMap(([name, value]) => [
      WINDOWS_BREAKAWAY_ENV_FLAG,
      `${name}=${value}`
    ]),
    LOOMD_WINDOWS_BREAKAWAY_CONTRACT.argsFlag,
    '--json',
    '--bind',
    spec.bindHost,
    '--port',
    String(spec.port)
  ])
}

export function hasWindowsLoomdLaunchReport(output: string): boolean {
  return parseWindowsBreakawayLaunchReport(LOOMD_WINDOWS_BREAKAWAY_CONTRACT, output) !== null
}

/** Return launched PID or surface native-breakaway refusal/failure. */
export function readWindowsLoomdLaunchReport(output: string): number {
  const report = parseWindowsBreakawayLaunchReport(LOOMD_WINDOWS_BREAKAWAY_CONTRACT, output)
  if (report?.method === 'breakaway') {
    return report.pid
  }
  if (report?.method === 'unavailable') {
    throw new LoomdWindowsLaunchRefusedError(
      report.step ? `${report.reason} at ${report.step}` : report.reason
    )
  }
  if (report?.method === 'failed') {
    throw new LoomdWindowsLaunchFailedError(
      `${report.reason}${report.step ? ` at ${report.step}` : ''} (code ${String(report.code ?? 0)})`
    )
  }
  throw new Error("loomd's Windows launcher did not start the candidate: no launch report.")
}
