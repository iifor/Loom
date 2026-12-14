// Redirect detached candidate stdout to its version directory so readiness does not hold SSH open.
import type { LoomdLaunchEnvEntry } from './loomd-host-transport'
import {
  LOOMD_LAUNCHER_FILENAME,
  LOOMD_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import { LOOMD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/loomd-distribution/loomd-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  remoteBasename,
  remoteDirname,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { LOOMD_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/loomd-server-launch-env'
import {
  assertPosixLoomdHost as assertPosixHost,
  LOOMD_LOG_FILENAME,
  LOOMD_PID_FILENAME,
  LOOMD_LAUNCH_MACHINE_COMMAND,
  LOOMD_PID_MACHINE_FILENAME,
  LOOMD_READINESS_FILENAME,
  LOOMD_READINESS_MAX_BYTES,
  posixProcessAliveShellFunction,
  posixProcessArgsShellFunction
} from './loomd-remote-host-support'
import {
  posixSlotProcessScanShellFunction,
  writeLoomdPidAtomicallyCommand
} from './loomd-remote-pid-marker'
import type { ServeReadiness } from '../../server/serve-readiness'
import { selectLoomdSlotRuntimeCommand } from './loomd-remote-runtime'
import { LOOMD_STOP_REQUEST_FILENAME } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'
import { loomdWindowsSlotOpCommand } from './loomd-remote-windows-node'
import {
  captureLoomdLaunchSshSessionCommand,
  recordsLoomdLaunchSshSession,
  writeLoomdLaunchSshSessionCommand
} from './loomd-launch-ssh-session'
import {
  LOOMD_E2E_IDLE_TIMEOUT_ENV,
  readLoomdE2EIdleTimeoutMs
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-idle-exit'
import { LOOMD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/loomd-managed-launch-env'

export type LoomdLaunchSpec = {
  remoteInstallDir: string
  nodePath: string
  fullVersion: string
  /** Shared across versions; rollback requires a snapshot. */
  userDataDir: string
  bindHost: string
  port: number
  /** Shared activation fence; managed SSH launches may idle out. */
  activationRoot: string
}

/** Older loomd versions ignore these launch variables. */
export function loomdManagedLaunchEnv(
  spec: LoomdLaunchSpec,
  env: NodeJS.ProcessEnv = process.env
): [string, string][] {
  const e2eTimeout = readLoomdE2EIdleTimeoutMs(env)
  return [
    [LOOMD_MANAGED_ACTIVATION_ROOT_ENV, spec.activationRoot],
    ...(e2eTimeout === null
      ? []
      : [[LOOMD_E2E_IDLE_TIMEOUT_ENV, String(e2eTimeout)] satisfies [string, string]])
  ]
}

/** WSL without systemd kills nohup children with wsl.exe --exec; use a separate session. */
export type LoomdLaunchDetach = 'nohup' | 'setsid'

const LOOMD_SETSID_PID_WAIT_TRIES = 100

/** Halving V8's 16 MB semi-spaces saves ~30 MB idle RSS; a CLI flag because the heap cannot be resized later. */
export const LOOMD_RUNTIME_V8_FLAGS = '--max-semi-space-size=8'

/** Pass bind explicitly so launch policy cannot change with installed-version defaults. */
export function loomdLaunchCommand(
  host: RemoteHostPlatform,
  spec: LoomdLaunchSpec,
  detach: LoomdLaunchDetach = 'nohup',
  hostEnv: readonly LoomdLaunchEnvEntry[] = []
): string {
  assertPosixHost(host)
  const dir = quotePosixShell(spec.remoteInstallDir)
  // Relative artifact paths reduce command size; every use follows the same-shell cd.
  const readiness = quotePosixShell(LOOMD_READINESS_FILENAME)
  const log = quotePosixShell(LOOMD_LOG_FILENAME)
  // PID writes run outside nohup’s backgrounded cd; reuse one absolute path to stay within command budgets.
  const pidFile = '"$loomd_pid"'
  // Liveness matches runtime argv against the absolute entry or standalone binary path.
  const entry = quotePosixShell(
    joinRemotePath(host, spec.remoteInstallDir, LOOMD_LAUNCHER_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(host, spec.remoteInstallDir, LOOMD_STANDALONE_POSIX_EXECUTABLE)
  )
  const baseDir = remoteDirname(spec.remoteInstallDir, host)
  // Tighten only the managed root, never an unrelated custom-slot parent.
  const privateDirs = [
    ...(remoteBasename(baseDir, host) === RELAY_REMOTE_DIR ? [baseDir] : []),
    spec.remoteInstallDir
  ]
  // Capture in the launching shell; detached subshell variables do not return here.
  const recordSession = detach === 'nohup' && recordsLoomdLaunchSshSession(host)
  const launchEnv = [
    `LOOM_VERSION=${quotePosixShell(spec.fullVersion)}`,
    `LOOM_USER_DATA=${quotePosixShell(spec.userDataDir)}`,
    ...loomdManagedLaunchEnv(spec).map(([name, value]) => `${name}=${quotePosixShell(value)}`)
  ]
  return [
    `loomd_pid=${quotePosixShell(joinRemotePath(host, spec.remoteInstallDir, LOOMD_PID_FILENAME))};`,
    // Record the launching machine before detaching; absent boot identity leaves it unverified.
    `{ ${LOOMD_LAUNCH_MACHINE_COMMAND};}>"$loomd_pid${LOOMD_PID_MACHINE_FILENAME.slice(LOOMD_PID_FILENAME.length)}" 2>/dev/null;`,
    ...(recordSession ? [captureLoomdLaunchSshSessionCommand()] : []),
    // Preserve login umask for daemon children creating user files.
    'loomd_login_umask=$(umask);',
    // Pairing-token artifacts need umask 077 from creation; semicolon also covers the external PID write.
    'umask 077;',
    // A failed write must not leave the previous run's PID to be judged instead (#51014). Not in the
    // && chain: nohup backgrounds that whole chain, where this would race the PID write below.
    `rm -f ${pidFile};`,
    // Tighten existing artifacts best-effort; umask cannot repair their modes.
    `{ chmod 700 ${privateDirs.map(quotePosixShell).join(' ')} 2>/dev/null || :; } &&`,
    `cd ${dir} &&`,
    `${selectLoomdSlotRuntimeCommand(host, spec.remoteInstallDir, spec.nodePath)} &&`,
    `if [ -x ${standalone} ]; then loomd_launch_entry=; loomd_launch_v8_flags=; else loomd_launch_entry=${entry}; loomd_launch_v8_flags=${quotePosixShell(LOOMD_RUNTIME_V8_FLAGS)}; fi &&`,
    // Truncate so relaunch cannot activate on the previous process’s readiness.
    `: > ${readiness} &&`,
    // Required: truncating redirects retain old file modes.
    `chmod 600 ${readiness} &&`,
    `{ chmod 600 ${pidFile} ${log} 2>/dev/null || :; } &&`,
    `rm -f ${quotePosixShell(LOOMD_STOP_REQUEST_FILENAME)} &&`,
    ...(detach === 'setsid'
      ? setsidLaunchTail(spec, readiness, log, pidFile, launchEnv, hostEnv)
      : [
          // Open redirects under 077 before restoring daemon login umask.
          '{ umask "$loomd_login_umask" && unset BUN_BE_BUN BUN_OPTIONS &&',
          ...launchEnv,
          // exec keeps $! equal to runtime PID; in-place launcher loading also preserves older clients’ argv checks.
          'exec nohup "$loomd_runtime" $loomd_runtime_flags $loomd_launch_v8_flags ${loomd_launch_entry:+"$loomd_launch_entry"}',
          `--json --bind ${quotePosixShell(spec.bindHost)} --port ${String(spec.port)};`,
          `} > ${readiness} 2>> ${log} < /dev/null &`,
          `${writeLoomdPidAtomicallyCommand('$!', '$loomd_pid')} &&`,
          ...(recordSession
            ? [`${writeLoomdLaunchSshSessionCommand(host, spec.userDataDir)} &&`]
            : []),
          `cat ${pidFile}`
        ])
  ].join(' ')
}

/** setsid -f exits its parent, so the exec child records $$; BusyBox uses background setsid without -f. */
function setsidLaunchTail(
  spec: LoomdLaunchSpec,
  readiness: string,
  log: string,
  pidFile: string,
  launchEnv: readonly string[],
  hostEnv: readonly LoomdLaunchEnvEntry[]
): string[] {
  return [
    ...launchEnv,
    // Only WSL setsid launches receive this marker.
    `${LOOMD_WSL_HOST_ENV}=1`,
    ...hostEnv.map(launchEnvAssignment),
    'sh -c \'loomd_detach() { if setsid -f true >/dev/null 2>&1; then setsid -f "$@"; ' +
      'else setsid "$@" & fi; }; loomd_detach "$@"\' loomd-detach',
    `sh -c '${writeLoomdPidAtomicallyCommand('$$', '$1')} && umask "$2" && shift 2 && unset BUN_BE_BUN BUN_OPTIONS && exec "$@"' loomd-launch ${pidFile}`,
    '"$loomd_login_umask"',
    '"$loomd_runtime" $loomd_runtime_flags $loomd_launch_v8_flags ${loomd_launch_entry:+"$loomd_launch_entry"}',
    `--json --bind ${quotePosixShell(spec.bindHost)} --port ${String(spec.port)}`,
    `> ${readiness} 2>> ${log} < /dev/null &&`,
    `loomd_wait=0; while [ ! -s ${pidFile} ] && [ "$loomd_wait" -lt ${LOOMD_SETSID_PID_WAIT_TRIES} ];`,
    'do sleep 0.05; loomd_wait=$((loomd_wait + 1)); done;',
    `cat ${pidFile}`
  ]
}

function launchEnvAssignment([name, value, mode]: LoomdLaunchEnvEntry): string {
  if (mode !== 'keep-existing') {
    return `${assertEnvName(name)}=${quotePosixShell(value)}`
  }
  // Inside "${NAME:-default}" quotes are literal, so only quote-free defaults are expressible.
  if (!/^[A-Za-z0-9._=:,/-]+$/.test(value)) {
    throw new Error(`loomd_launch_env_default_invalid:${name}`)
  }
  return `${assertEnvName(name)}="\${${name}:-${value}}"`
}

function assertEnvName(name: string): string {
  if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) {
    throw new Error(`loomd_launch_env_name_invalid:${name}`)
  }
  return name
}

export function readLoomdReadinessCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  assertPosixHost(host)
  const readiness = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, LOOMD_READINESS_FILENAME)
  )
  return `head -c ${LOOMD_READINESS_MAX_BYTES + 1} ${readiness} 2>/dev/null || true`
}

/** LIVE/DEAD/UNKNOWN distinguish proven state from missing/denied identity probes.
 * No PID or readiness file means NEVER_LAUNCHED, which also proves this slot has no process. */
export function loomdLivenessProbeCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  if (isWindowsRemoteHost(host)) {
    return loomdWindowsSlotOpCommand(host, remoteInstallDir, 'liveness', [remoteInstallDir])
  }
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, LOOMD_PID_FILENAME))
  const readiness = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, LOOMD_READINESS_FILENAME)
  )
  const launcher = quotePosixShell(joinRemotePath(host, remoteInstallDir, LOOMD_LAUNCHER_FILENAME))
  const server = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, LOOMD_SERVER_ENTRY_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, LOOMD_STANDALONE_POSIX_EXECUTABLE)
  )
  return [
    posixProcessAliveShellFunction({ refuseUnverifiable: true }),
    posixProcessArgsShellFunction(),
    // PID reuse needs argv identity; absent ps leaves conservative liveness checks to decide.
    `loomd_launcher=${launcher}; loomd_server=${server}; loomd_standalone=${standalone};`,
    // The probe's own shell, or the shell wrapping it, carries the slot paths in its argv; after a
    // restart either can hold the old PID. A shell elsewhere may be an older launcher's live parent.
    // Match standalone server flag `--json` so BUN_BE_BUN child workers (detached daemon/CLI) never mimic server liveness.
    'loomd_reused() { { [ "$1" = "$$" ] || [ "$1" = "$PPID" ]; } && return 0; ' +
      'args=$(loomd_args "$1") && [ -n "$args" ] && ' +
      'case "$args" in *"$loomd_launcher"* | *"$loomd_server"* | *"$loomd_standalone --json"*) return 1;; *) return 0;; esac; };',
    posixSlotProcessScanShellFunction(),
    `pid=$(cat ${pidFile} 2>/dev/null);`,
    'case "$pid" in',
    `"" ) if [ -e ${pidFile} ] || [ -e ${readiness} ]; then loomd_unnamed; else echo ${LOOMD_NEVER_LAUNCHED}; fi;;`,
    '*[!0-9]* ) loomd_unnamed;;',
    '* ) if loomd_reused "$pid"; then echo DEAD; elif loomd_alive "$pid"; then echo LIVE; else echo DEAD; fi;;',
    'esac'
  ].join(' ')
}

export const LOOMD_NEVER_LAUNCHED = 'NEVER_LAUNCHED'

export type LoomdLiveness = 'LIVE' | 'DEAD' | 'UNKNOWN' | typeof LOOMD_NEVER_LAUNCHED

export function parseLoomdLiveness(output: string): LoomdLiveness {
  const value = output.trim().split('\n').pop()?.trim()
  return value === 'LIVE' || value === 'DEAD' || value === LOOMD_NEVER_LAUNCHED ? value : 'UNKNOWN'
}

/** Only DEAD/NEVER_LAUNCHED permit lifecycle changes; UNKNOWN proves nothing. */
export function loomdLivenessProvenExited(liveness: LoomdLiveness): boolean {
  return liveness === 'DEAD' || liveness === LOOMD_NEVER_LAUNCHED
}

export function loomdLivenessAnswerBlocksGc(output: string): boolean {
  return loomdLivenessBlocksGc(parseLoomdLiveness(output))
}

export function loomdLivenessBlocksGc(liveness: LoomdLiveness): boolean {
  return !loomdLivenessProvenExited(liveness)
}

export type LoomdReadinessParse =
  | { state: 'ready'; readiness: ServeReadiness }
  | { state: 'pending' }
  | { state: 'malformed'; reason: string }

/** Treat an unfinished last line as pending; polling can race a candidate stdout append. */
export function parseLoomdReadinessOutput(raw: string): LoomdReadinessParse {
  if (Buffer.byteLength(raw, 'utf8') > LOOMD_READINESS_MAX_BYTES) {
    return { state: 'malformed', reason: 'readiness payload exceeds the 256 KiB limit' }
  }
  const lines = raw.split('\n')
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) {
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      // Only an unterminated last line can recover from a partial write.
      return index === lines.length - 1
        ? { state: 'pending' }
        : { state: 'malformed', reason: 'readiness line is not valid JSON' }
    }
    if (typeof parsed !== 'object' || parsed === null) {
      continue
    }
    const payload = parsed as { type?: unknown }
    if (payload.type !== 'loom_server_ready') {
      return {
        state: 'malformed',
        reason: `expected an loom_server_ready line, got type=${JSON.stringify(payload.type)}`
      }
    }
    return { state: 'ready', readiness: toServeReadiness(payload as Record<string, unknown>) }
  }
  return { state: 'pending' }
}

function toServeReadiness(payload: Record<string, unknown>): ServeReadiness {
  return {
    runtimeId: typeof payload.runtimeId === 'string' ? payload.runtimeId : '',
    boundEndpoint: typeof payload.boundEndpoint === 'string' ? payload.boundEndpoint : null,
    advertisedEndpoint:
      typeof payload.advertisedEndpoint === 'string' ? payload.advertisedEndpoint : null,
    managedWslCliReconciliation:
      payload.managedWslCliReconciliation === 'pending' ||
      payload.managedWslCliReconciliation === 'failed'
        ? payload.managedWslCliReconciliation
        : 'settled',
    pairing: payload.pairing as ServeReadiness['pairing'],
    ...(payload.health ? { health: payload.health as ServeReadiness['health'] } : {})
  }
}
