import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { LoomdActivationRecord } from '../activation/loomd-activation-record'
import { readLoomdActivationRecord } from '../activation/loomd-activation-record-store'
import { resolveLoomdRuntimeTarget } from '../lifecycle/loomd-runtime-target'
import { LINUX_LIBC_FIRST_PROBE } from '../../node-runtime/linux-libc-probe'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { prepareWindowsLoomdHost } from '../host-state/loomd-windows-host-preparation'
import {
  isWslLoomdHostTarget,
  type LoomdHostTarget,
  type LoomdHostTransport
} from './loomd-host-transport'
import {
  decideLoomdMachineHome,
  loomdMachineDataRoot,
  loomdMachineHomeDir,
  loomdMachineHomeProbeCommand,
  loomdMachineOwnershipUnresolvedMessage,
  parseLoomdMachineHomeProbe
} from '../host-state/loomd-machine-home'
import {
  loomdMachineClaimCommand,
  readLoomdMachineClaimAnswer
} from '../host-state/loomd-machine-claim-command'
import { execLoomdRemote, type LoomdRemoteExecTarget } from './loomd-remote-runtime-control'
import { readRemoteHomeCommand } from '../../ssh/remote-exec/ssh-remote-commands'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  normalizeRemoteHome,
  validateRemoteHome,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { detectRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform-detection'
import { LoomdHostUnsupportedError } from '../../loomd/diagnostics/loomd-host-unavailable'
import { rememberSshHostPlatform } from '../../ssh/remote-host/ssh-host-platform-memo'

/** Default SSH generic retains compatibility with lifecycle consumers requiring SSH-only fields. */
export type LoomdRemoteContext<Target extends LoomdHostTarget = SshTarget> = {
  activationRecord: LoomdActivationRecord
  /** Select a compatible runtime when host glibc is below the default pin's floor. */
  serverTarget: NodeRuntimeTarget
  connection: LoomdHostTransport
  host: RemoteHostPlatform
  /** Login or machine-specific home for shared-home isolation; userDataDir must follow the same owner. */
  remoteHome: string
  target: Target
  userDataDir: string
}

export async function resolveLoomdRemoteContext<Target extends LoomdHostTarget = SshTarget>(
  target: Target,
  connection: LoomdHostTransport,
  signal?: AbortSignal,
  detectedHost?: RemoteHostPlatform,
  /**
   * Facts the caller already read on this host. `loginHome` serves only login-home placement;
   * `firstLibcProbeOutput` answers the libc probe's first command, whose fallbacks still run.
   */
  known: {
    loginHome?: string
    firstLibcProbeOutput?: string
    /** Replaces the plain activation record read; WSL reads its connect snapshot here. */
    readActivationRecord?: (
      target: LoomdRemoteExecTarget & { remoteHome: string; userDataDir: string }
    ) => Promise<LoomdActivationRecord>
  } = {}
): Promise<LoomdRemoteContext<Target>> {
  const host = detectedHost ?? (await detectRemoteHostPlatform(connection, { signal }))
  if (!host) {
    throw new LoomdHostUnsupportedError(
      isWslLoomdHostTarget(target)
        ? 'Loom’s server doesn’t support this WSL distro’s platform. Use an x64 or arm64 Linux distro.'
        : 'Loom’s server doesn’t support this SSH host’s platform.'
    )
  }
  const remote = { conn: connection, host, signal }
  const { loomdHome: remoteHome, userDataDir } = await resolveLoomdMachineHome(
    remote,
    !isWslLoomdHostTarget(target),
    known.loginHome
  )
  let firstLibcProbeOutput = known.firstLibcProbeOutput
  const serverTarget = await resolveLoomdRuntimeTarget({
    conn: connection,
    host,
    signal,
    ...(firstLibcProbeOutput === undefined
      ? {}
      : {
          exec: async (command: string) => {
            if (command === LINUX_LIBC_FIRST_PROBE && firstLibcProbeOutput !== undefined) {
              const output = firstLibcProbeOutput
              firstLibcProbeOutput = undefined
              return output
            }
            // The fallbacks run exactly as the default exec would.
            return execCommand(connection, command, { signal })
          }
        })
  })
  if (!isWslLoomdHostTarget(target)) {
    rememberSshHostPlatform(target.id, host, serverTarget)
  }
  if (isWindowsRemoteHost(host)) {
    // Prepare pinned Node before even reading activation state on Windows.
    await prepareWindowsLoomdHost({
      conn: connection,
      host,
      remoteHome,
      serverTarget,
      signal
    })
  }
  const activationRecord = await (known.readActivationRecord ?? readLoomdActivationRecord)({
    ...remote,
    remoteHome,
    userDataDir
  })
  return {
    activationRecord,
    serverTarget,
    connection,
    host,
    remoteHome,
    target,
    userDataDir
  }
}

/** Resolve per-machine state for shared POSIX homes; Windows and WSL retain login-home placement. */
export async function resolveLoomdMachineHome(
  remote: LoomdRemoteExecTarget,
  keyByMachine: boolean,
  knownLoginHome?: string
): Promise<{ loginHome: string; loomdHome: string; userDataDir: string }> {
  const { host } = remote
  if (!keyByMachine || isWindowsRemoteHost(host)) {
    const loginHome = normalizeRemoteHome(
      knownLoginHome ?? (await execLoomdRemote(remote, readRemoteHomeCommand(host))),
      host
    )
    if (!validateRemoteHome(loginHome, host)) {
      throw new Error(`Remote home is not a valid path: ${loginHome.slice(0, 100)}`)
    }
    return {
      loginHome,
      loomdHome: loginHome,
      userDataDir: joinRemotePath(host, loginHome, '.loom')
    }
  }
  const probe = parseLoomdMachineHomeProbe(
    await execLoomdRemote(remote, loomdMachineHomeProbeCommand(host)),
    host
  )
  const { loginHome } = probe
  let decision = decideLoomdMachineHome(probe, host)
  if (decision.kind === 'unresolved') {
    throw new Error(
      loomdMachineOwnershipUnresolvedMessage(
        decision.machineKey,
        probe.identity?.hostname ?? null,
        decision.cause
      )
    )
  }
  if (decision.kind === 'claim') {
    const won = readLoomdMachineClaimAnswer(
      await execLoomdRemote(remote, loomdMachineClaimCommand(host, loginHome, decision.machineKey))
    )
    if (won.state !== 'present') {
      throw new Error(won.message)
    }
    decision =
      won.machineKey === decision.machineKey
        ? { kind: 'login-home' }
        : { kind: 'machine-home', machineKey: decision.machineKey }
  }
  if (decision.kind === 'login-home') {
    return {
      loginHome,
      loomdHome: loginHome,
      userDataDir: joinRemotePath(host, loginHome, '.loom')
    }
  }
  const loomdHome = loomdMachineHomeDir(host, loginHome, decision.machineKey)
  await execLoomdRemote(remote, `umask 077; mkdir -p ${quotePosixShell(loomdHome)}`)
  return {
    loginHome,
    loomdHome,
    userDataDir: loomdMachineDataRoot(host, loginHome, decision.machineKey)
  }
}
