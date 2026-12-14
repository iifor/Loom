/** macOS pins Local Network attribution at spawn: SSH-launched terminals can lose LAN access after sshd-session exits (#25934; Apple TN3179). Record the nearest session plus start time and matching slot PID; preserve earlier attribution while a live terminal daemon survives loomd restarts. */
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { LOOMD_PID_FILENAME } from './loomd-remote-host-support'

export const LOOMD_LAUNCH_SSH_SESSION_FILENAME = '.loomd-launch-ssh-session'

const LOCAL_NETWORK_PRIVACY_MAJOR = 15
// Bounds the ancestor walk; real chains are a few processes deep.
const MAX_ANCESTOR_DEPTH = 32

export function recordsLoomdLaunchSshSession(host: RemoteHostPlatform): boolean {
  return host.os === 'darwin'
}

/** Choose the nearest sshd ancestor, which exits with this session; a listener farther up would remain alive. */
export function loomdSshSessionAncestorShellFunction(): string {
  return (
    'loomd_ssh_session() { loomd_sp=$1; loomd_si=0; ' +
    `while [ "$loomd_si" -lt ${MAX_ANCESTOR_DEPTH} ]; do ` +
    'case "$loomd_sp" in "" | *[!0-9]* | 0 | 1) return 1;; esac; ' +
    'loomd_sc=$(ps -o comm= -p "$loomd_sp" 2>/dev/null) || return 1; ' +
    'case "${loomd_sc##*/}" in sshd*) ' +
    'loomd_ss=$(ps -o lstart= -p "$loomd_sp" 2>/dev/null) || return 1; ' +
    // Why unquoted: normalizes lstart's padding so a later read compares equal.
    'echo "$loomd_sp" $loomd_ss; return 0;; esac; ' +
    'loomd_sp=$(ps -o ppid= -p "$loomd_sp" 2>/dev/null | tr -d " "); ' +
    'loomd_si=$((loomd_si + 1)); done; return 1; };'
  )
}

/** Capture before detach without failing launch. */
export function captureLoomdLaunchSshSessionCommand(): string {
  return (
    `${loomdSshSessionAncestorShellFunction()} ` +
    'loomd_session=$(loomd_ssh_session "$$" 2>/dev/null) || loomd_session=;'
  )
}

function recordPath(host: RemoteHostPlatform, userDataDir: string): string {
  return quotePosixShell(joinRemotePath(host, userDataDir, LOOMD_LAUNCH_SSH_SESSION_FILENAME))
}

/** Return 0 for this root's live daemon, 1 for absence, 2 for unreadable argv; PID files alone may name recycled processes. */
function liveDaemonShellFunction(host: RemoteHostPlatform, userDataDir: string): string {
  const daemonDir = quotePosixShell(joinRemotePath(host, userDataDir, 'daemon'))
  return (
    `loomd_daemon_live() { loomd_ddir=${daemonDir}; for loomd_df in "$loomd_ddir"/daemon-v*.pid; do ` +
    '[ -f "$loomd_df" ] || continue; ' +
    'loomd_dp=$(sed -n \'s/.*"pid":\\([0-9][0-9]*\\).*/\\1/p\' "$loomd_df" | head -n 1); ' +
    '[ -n "$loomd_dp" ] || continue; ' +
    'kill -0 "$loomd_dp" 2>/dev/null || continue; ' +
    'loomd_da=$(ps -o args= -p "$loomd_dp" 2>/dev/null); [ -n "$loomd_da" ] || return 2; ' +
    'case "$loomd_da" in *daemon-entry*"$loomd_ddir"* | *"$loomd_ddir"*daemon-entry*) return 0;; esac; ' +
    'done; return 1; };'
  )
}

/** After recording $!, preserve the live daemon's earlier session; otherwise record this launch's session. */
export function writeLoomdLaunchSshSessionCommand(
  host: RemoteHostPlatform,
  userDataDir: string
): string {
  const file = recordPath(host, userDataDir)
  return (
    // First-deploy detach may run before loomd creates its data root.
    `{ loomd_bg=$!; ( umask 077; mkdir -p ${quotePosixShell(userDataDir)} ); ` +
    `${liveDaemonShellFunction(host, userDataDir)} ` +
    'loomd_daemon_live; loomd_dl=$?; ' +
    'if [ "$loomd_dl" = 0 ]; then ' +
    `loomd_prev=$(cat ${file}); rm -f ${file}; set -- $loomd_prev; ` +
    `[ "$#" -lt 3 ] || { shift; ( umask 077; echo "$loomd_bg" "$@" > ${file} ); }; ` +
    // Unreadable daemon identity leaves attribution unknown, never assigned to this launch.
    `elif [ "$loomd_dl" = 2 ]; then rm -f ${file}; ` +
    `else rm -f ${file}; [ -z "$loomd_session" ] || ` +
    `( umask 077; echo "$loomd_bg" $loomd_session > ${file} ); fi; :; } 2>/dev/null`
  )
}

export function loomdLaunchSshSessionProbeCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  userDataDir: string
): string {
  const file = recordPath(host, userDataDir)
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, LOOMD_PID_FILENAME))
  return [
    'loomd_mac=$(sw_vers -productVersion 2>/dev/null) || { echo NOT_APPLICABLE; exit 0; };',
    'loomd_major=${loomd_mac%%.*};',
    'case "$loomd_major" in "" | *[!0-9]*) echo UNVERIFIABLE; exit 0;; esac;',
    `[ "$loomd_major" -ge ${LOCAL_NETWORK_PRIVACY_MAJOR} ] || { echo NOT_APPLICABLE; exit 0; };`,
    `loomd_rec=$(cat ${file} 2>/dev/null) || { echo NOT_RECORDED; exit 0; };`,
    `loomd_pid=$(cat ${pidFile} 2>/dev/null);`,
    'set -- $loomd_rec;',
    'case "$1:$2" in *[!0-9:]* | :* | *:) echo NOT_RECORDED; exit 0;; esac;',
    '[ "$1" = "$loomd_pid" ] || { echo NOT_RECORDED; exit 0; };',
    'loomd_sshd=$2; shift 2; loomd_want=$*;',
    // A ps that can't list this shell can't prove another process absent.
    'ps -o pid= -p "$$" >/dev/null 2>&1 || { echo UNVERIFIABLE; exit 0; };',
    'loomd_now=$(ps -o lstart= -p "$loomd_sshd" 2>/dev/null); loomd_now=$(echo $loomd_now);',
    // A reused PID with another start time is a different process: the session is gone.
    'if [ -z "$loomd_now" ] || [ "$loomd_now" != "$loomd_want" ]; then echo EXITED; else echo LIVE; fi'
  ].join(' ')
}

/** `not-recorded` covers older launches and clients: the condition is unknown, never assumed. */
export type LoomdLaunchSshSession =
  | 'live'
  | 'exited'
  | 'unverifiable'
  | 'not-recorded'
  | 'not-applicable'

export function parseLoomdLaunchSshSession(output: string): LoomdLaunchSshSession {
  switch (output.trim().split('\n').pop()?.trim() ?? '') {
    case 'LIVE':
      return 'live'
    case 'EXITED':
      return 'exited'
    case 'NOT_RECORDED':
      return 'not-recorded'
    case 'NOT_APPLICABLE':
      return 'not-applicable'
    default:
      return 'unverifiable'
  }
}
