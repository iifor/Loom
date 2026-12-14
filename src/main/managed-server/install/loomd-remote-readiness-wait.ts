// Wait on-host in one bounded exec; repeated SSH polling spawned process bursts and triggered Windows EDR.
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import {
  LOOMD_PID_FILENAME,
  LOOMD_PID_MACHINE_FILENAME,
  LOOMD_READINESS_FILENAME,
  LOOMD_READINESS_MAX_BYTES,
  LOOMD_LAUNCH_MACHINE_COMMAND,
  POSIX_NO_SUCH_PROCESS_CASE
} from './loomd-remote-host-support'
import {
  parseLoomdReadinessOutput,
  readLoomdReadinessCommand,
  type LoomdReadinessParse
} from './loomd-remote-launch'
import {
  loomdWindowsSlotOpCommand,
  readLoomdWindowsEncodedAnswer
} from './loomd-remote-windows-node'
import { LOOMD_WINDOWS_READINESS_MARKER } from '../host-state/loomd-windows-host-script'

// Stay below the 30-second exec timeout so waits can answer before channel expiry.
export const LOOMD_READINESS_WAIT_MAX_SECONDS = 20

const LOOMD_LAUNCH_EXITED_MARKER = 'LOOMD_LAUNCH_EXITED'

function posixReadinessWaitCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  waitSeconds: number
): string {
  const file = quotePosixShell(joinRemotePath(host, remoteInstallDir, LOOMD_READINESS_FILENAME))
  const read = `head -c ${LOOMD_READINESS_MAX_BYTES + 1} ${file} 2>/dev/null`
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, LOOMD_PID_FILENAME))
  const pidMachine = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, LOOMD_PID_MACHINE_FILENAME)
  )
  return [
    // Fail early only on proven exit from the launching machine; shared homes and unverified PIDs must keep waiting.
    `loomd_launch_here() { loomd_recorded=$(cat ${pidMachine} 2>/dev/null) && [ -n "$loomd_recorded" ] && [ "$loomd_recorded" = "$(${LOOMD_LAUNCH_MACHINE_COMMAND} 2>/dev/null)" ]; };`,
    `loomd_launch_exited() { loomd_launch_here || return 1; pid=$(cat ${pidFile} 2>/dev/null); case "$pid" in "" | *[!0-9]*) return 1;; esac;`,
    `probe_error=$(LC_ALL=C kill -0 "$pid" 2>&1) || { case "$probe_error" in ${POSIX_NO_SUCH_PROCESS_CASE}) return 0;; esac; return 1; };`,
    'case "$(ps -o stat= -p "$pid" 2>/dev/null)" in Z*) return 0;; esac; return 1; };',
    // Probe fractional sleep once; POSIX hosts may support only integer seconds.
    'if sleep 0.05 2>/dev/null; then loomd_readiness_wait_step=0.05; loomd_readiness_full_every=5;',
    'else loomd_readiness_wait_step=1; loomd_readiness_full_every=1; fi;',
    // Bound elapsed time, not iterations: slow filesystem reads otherwise overrun the client exec deadline.
    `loomd_readiness_wait_end=$(($(date +%s) + ${waitSeconds})); loomd_readiness_polls=0;`,
    // Between full checks (every 0.25 s) only a builtin test watches for the file, so polling spawns nothing.
    `while :; do if [ -s ${file} ] || [ $((loomd_readiness_polls % loomd_readiness_full_every)) -eq 0 ]; then`,
    '[ "$(date +%s)" -lt "$loomd_readiness_wait_end" ] || break;',
    `[ "$(${read} | wc -l)" -gt 0 ] && break;`,
    `[ "$(${read} | wc -c)" -gt ${LOOMD_READINESS_MAX_BYTES} ] && break;`,
    `loomd_launch_exited && { echo ${LOOMD_LAUNCH_EXITED_MARKER}; break; };`,
    'fi; loomd_readiness_polls=$((loomd_readiness_polls + 1)); sleep "$loomd_readiness_wait_step"; done;',
    `${read} || true`
  ].join(' ')
}

export function loomdReadinessWaitCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  waitSeconds: number
): string {
  const seconds = Math.max(0, Math.min(LOOMD_READINESS_WAIT_MAX_SECONDS, Math.ceil(waitSeconds)))
  if (!isWindowsRemoteHost(host)) {
    return posixReadinessWaitCommand(host, remoteInstallDir, seconds)
  }
  return loomdWindowsSlotOpCommand(host, remoteInstallDir, 'readiness-wait', [
    joinRemotePath(host, remoteInstallDir, LOOMD_READINESS_FILENAME),
    String(LOOMD_READINESS_MAX_BYTES),
    String(seconds)
  ])
}

export function parseLoomdReadinessWaitOutput(
  host: RemoteHostPlatform,
  output: string
): LoomdReadinessParse {
  return parseLoomdReadinessOutput(
    isWindowsRemoteHost(host)
      ? (readLoomdWindowsEncodedAnswer(output, LOOMD_WINDOWS_READINESS_MARKER) ?? '')
      : withoutLaunchExitedMarker(output)
  )
}

export function loomdLaunchExitedDuringWait(host: RemoteHostPlatform, output: string): boolean {
  return !isWindowsRemoteHost(host) && output.startsWith(`${LOOMD_LAUNCH_EXITED_MARKER}\n`)
}

function withoutLaunchExitedMarker(output: string): string {
  return output.startsWith(`${LOOMD_LAUNCH_EXITED_MARKER}\n`)
    ? output.slice(LOOMD_LAUNCH_EXITED_MARKER.length + 1)
    : output
}

export function readLoomdReadinessNowCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  // Windows host wait with zero delay substitutes for the unavailable head command.
  return isWindowsRemoteHost(host)
    ? loomdReadinessWaitCommand(host, remoteInstallDir, 0)
    : readLoomdReadinessCommand(host, remoteInstallDir)
}
