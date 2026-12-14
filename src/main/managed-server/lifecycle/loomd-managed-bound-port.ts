// Preferred ports may belong to other runtimes; tunnel to the active slot's published bound port.
import {
  getRuntimeSshAccess,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { ServeReadiness } from '../../server/serve-readiness'
import { managedLoomdInstallDir } from './loomd-managed-runtime-context'
import { resolveLoomdRemoteContext } from '../install/loomd-remote-context'
import {
  parseLoomdReadinessWaitOutput,
  readLoomdReadinessNowCommand
} from '../install/loomd-remote-readiness-wait'
import {
  execLoomdRemote,
  type LoomdRemoteExecTarget
} from '../install/loomd-remote-runtime-control'
import type { LoomdHostTarget, LoomdHostTransport } from '../install/loomd-host-transport'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'

export type LoomdTunnelPortInput = {
  environment: KnownRuntimeEnvironment
  target: SshTarget
  connection: LoomdHostTransport
}

export function loomdBoundPort(readiness: Pick<ServeReadiness, 'boundEndpoint'>): number | null {
  if (!readiness.boundEndpoint) {
    return null
  }
  try {
    const port = Number(new URL(readiness.boundEndpoint).port)
    return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : null
  } catch {
    return null
  }
}

async function readManagedLoomdSlotReadiness(
  target: LoomdRemoteExecTarget & { remoteInstallDir: string }
): Promise<ServeReadiness | null> {
  const parsed = parseLoomdReadinessWaitOutput(
    target.host,
    await execLoomdRemote(
      target,
      readLoomdReadinessNowCommand(target.host, target.remoteInstallDir)
    )
  )
  return parsed.state === 'ready' ? parsed.readiness : null
}

export async function readActiveManagedLoomdReadiness(input: {
  target: LoomdHostTarget
  connection: LoomdHostTransport
}): Promise<ServeReadiness | null> {
  const context = await resolveLoomdRemoteContext(input.target, input.connection)
  const active = context.activationRecord.active
  if (!active) {
    return null
  }
  return readManagedLoomdSlotReadiness({
    conn: context.connection,
    host: context.host,
    remoteHome: context.remoteHome,
    remoteInstallDir: managedLoomdInstallDir(context, active)
  })
}

async function readActiveSlotBoundPort(input: LoomdTunnelPortInput): Promise<number | null> {
  if (!input.environment.loomdDeployment) {
    return null
  }
  const readiness = await readActiveManagedLoomdReadiness(input)
  return readiness ? loomdBoundPort(readiness) : null
}

export async function resolveManagedLoomdTunnelPort(input: LoomdTunnelPortInput): Promise<number> {
  const access = getRuntimeSshAccess(input.environment)
  if (!access) {
    throw new Error('Managed loomd environment is missing its SSH tunnel dependency.')
  }
  try {
    return (await readActiveSlotBoundPort(input)) ?? access.remotePort
  } catch (error) {
    // Post-forward identity validation still detects a wrong server when falling back.
    console.warn(
      '[ssh] Could not read the managed Loom server port; trying the preferred one:',
      error
    )
    return access.remotePort
  }
}

/** Missing or unreadable published ports never justify moving an existing tunnel. */
export async function readManagedLoomdPublishedPort(
  input: LoomdTunnelPortInput
): Promise<number | null> {
  try {
    return await readActiveSlotBoundPort(input)
  } catch {
    return null
  }
}

/** The server key the active slot offers to new pairings; null when unpublished or unreadable. */
export async function readManagedLoomdPublishedKey(
  input: LoomdTunnelPortInput
): Promise<string | null> {
  if (!input.environment.loomdDeployment) {
    return null
  }
  try {
    const readiness = await readActiveManagedLoomdReadiness(input)
    return readiness?.pairing.available
      ? (parsePairingCode(readiness.pairing.url)?.publicKeyB64 ?? null)
      : null
  } catch {
    return null
  }
}
