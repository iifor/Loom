import { randomUUID } from 'node:crypto'
import { LOOMD_NODE_RUNTIME_IDENTITY } from '../../../shared/remote-runtime/loomd-distribution/loomd-node-runtime-identity'
import { LOOMD_NODE_RUNTIME_MARKER_FILENAME } from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import { LOOMD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/loomd-distribution/loomd-standalone-executable'
import {
  LOOMD_PROFILE_PREFLIGHT_FLAG,
  LOOMD_PROFILE_PREFLIGHT_TIMEOUT_MS,
  LOOMD_RECORD_STARTUP_QUALIFICATION_ENV,
  parseLoomdProfilePreflight,
  type LoomdPreflightRuntimeIdentity,
  type LoomdProfilePreflightResponse
} from '../../../shared/remote-runtime/loomd-distribution/loomd-profile-preflight'
import { assertPosixLoomdHost } from './loomd-remote-host-support'
import {
  loomdWindowsNodeCommandLine,
  loomdWindowsSlotOpCommand,
  readLoomdWindowsEncodedAnswer
} from './loomd-remote-windows-node'
import { readWindowsLoomdSlotEntry } from './loomd-remote-launch-windows'
import { LOOMD_WINDOWS_RUNTIME_MARKER } from '../host-state/loomd-windows-host-script'
import { loomdNodeSlotRuntimeCommand, selectLoomdSlotEntryCommand } from './loomd-remote-runtime'
import { execCommand, isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { SYSTEM_SSH_TRANSPORT_EXIT_CODE } from '../../ssh/system-transport/system-ssh-operation-lifecycle'
import { errorMessage } from '../../../shared/errors/error-message'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import type { LoomdHostTransport } from './loomd-host-transport'

/** The preflight timed out or lost its channel before the host answered, so it proves nothing about the host. */
export class LoomdPreflightUnansweredError extends Error {
  constructor(cause: unknown) {
    super(errorMessage(cause), { cause })
    this.name = 'LoomdPreflightUnansweredError'
  }
}

export function loomdProfilePreflightCommand(
  host: RemoteHostPlatform,
  directory: string,
  nonce: string,
  probeDaemonsUnder?: string,
  recordStartupQualification = false
): string {
  assertPosixLoomdHost(host)
  const standalone = quotePosixShell(
    joinRemotePath(host, directory, LOOMD_STANDALONE_POSIX_EXECUTABLE)
  )
  // New candidates use either a standalone binary or pinned Node; host Node fallback could mask an incomplete slot.
  const marker = quotePosixShell(
    joinRemotePath(host, directory, LOOMD_NODE_RUNTIME_MARKER_FILENAME)
  )
  const launch = [
    'LOOM_BACKGROUND_LAUNCH=1',
    ...(recordStartupQualification ? [`${LOOMD_RECORD_STARTUP_QUALIFICATION_ENV}=1`] : []),
    '"$loomd_runtime"',
    '${loomd_entry:+"$loomd_entry"}',
    LOOMD_PROFILE_PREFLIGHT_FLAG,
    quotePosixShell(nonce),
    ...(probeDaemonsUnder === undefined ? [] : [quotePosixShell(probeDaemonsUnder)])
  ].join(' ')
  return (
    `if [ -x ${standalone} ]; then loomd_runtime=${standalone}; loomd_entry=; ` +
    `elif [ -e ${marker} ]; then ${loomdNodeSlotRuntimeCommand(host, directory)}${selectLoomdSlotEntryCommand(host, directory)}; ` +
    `else exit 78; fi; unset BUN_BE_BUN BUN_OPTIONS; ${launch}`
  )
}

/** Qualify the candidate; given the served data root, it also names the daemon generations alive there. */
export async function preflightInstalledLoomd(options: {
  conn: LoomdHostTransport
  host: RemoteHostPlatform
  remoteInstallDir: string
  probeDaemonsUnder?: string
  /** POSIX only: the candidate records its startup qualification once its full check passes. */
  recordStartupQualification?: boolean
  fullVersion: string
  /** Override for cross-version updates whose bundled Node differs from the running build's pin. */
  expectedRuntimeIdentity?: LoomdPreflightRuntimeIdentity
  signal?: AbortSignal
}): Promise<LoomdProfilePreflightResponse> {
  const nonce = randomUUID()
  const command = isWindowsRemoteHost(options.host)
    ? await windowsLoomdProfilePreflightCommand(options, nonce)
    : loomdProfilePreflightCommand(
        options.host,
        options.remoteInstallDir,
        nonce,
        options.probeDaemonsUnder,
        options.recordStartupQualification
      )
  const output = await execPreflightCommand(options.conn, command, {
    signal: options.signal,
    timeoutMs: LOOMD_PROFILE_PREFLIGHT_TIMEOUT_MS,
    wrapCommand: !isWindowsRemoteHost(options.host)
  })
  return parseLoomdProfilePreflight(
    output,
    nonce,
    options.expectedRuntimeIdentity ?? [
      LOOMD_NODE_RUNTIME_IDENTITY,
      { runtime: 'bun', runtimeVersion: '*' }
    ],
    options.fullVersion
  )
}

async function execPreflightCommand(
  conn: LoomdHostTransport,
  command: string,
  options: NonNullable<Parameters<typeof execCommand>[2]>
): Promise<string> {
  const systemSsh = conn.usesSystemSshTransport?.() === true
  try {
    return await execCommand(conn, command, options)
  } catch (error) {
    // Only the remote command's own exit is the host's answer; OpenSSH exits 255 for itself.
    const hostExited =
      isSshCommandExitError(error) &&
      !(systemSsh && error.exitCode === SYSTEM_SSH_TRANSPORT_EXIT_CODE)
    if (hostExited || options.signal?.aborted) {
      throw error
    }
    throw new LoomdPreflightUnansweredError(error)
  }
}

// Windows uses plain argv; loomd opens no window and needs no background-launch environment.
async function windowsLoomdProfilePreflightCommand(
  options: {
    conn: LoomdHostTransport
    host: RemoteHostPlatform
    remoteInstallDir: string
    probeDaemonsUnder?: string
    signal?: AbortSignal
  },
  nonce: string
): Promise<string> {
  const { host, remoteInstallDir } = options
  const slotAnswer = await execPreflightCommand(
    options.conn,
    loomdWindowsSlotOpCommand(host, remoteInstallDir, 'slot-runtime', [remoteInstallDir]),
    { signal: options.signal, wrapCommand: false }
  )
  const runtime = readLoomdWindowsEncodedAnswer(slotAnswer, LOOMD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this loomd slot needs.')
  }
  const slotEntry = readWindowsLoomdSlotEntry(slotAnswer, host, remoteInstallDir)
  return loomdWindowsNodeCommandLine(runtime, [
    ...(slotEntry ? [slotEntry] : []),
    LOOMD_PROFILE_PREFLIGHT_FLAG,
    nonce,
    ...(options.probeDaemonsUnder === undefined ? [] : [options.probeDaemonsUnder])
  ])
}
