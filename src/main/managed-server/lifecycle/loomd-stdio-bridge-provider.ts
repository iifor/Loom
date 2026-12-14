// Lost channels drop their sockets but keep the listener; tunnel reconnect logic owns recovery.
import { LoomdStdioBridgeUnavailableError } from '../../loomd/diagnostics/loomd-host-unavailable'
import type { LoomdHostTransport } from '../install/loomd-host-transport'
import {
  checkLoomdStdioBridge,
  openLoomdStdioBridgeChannel,
  resolveLoomdStdioBridge,
  type LoomdStdioBridge
} from './loomd-stdio-bridge'
import { listenLoomdStdioBridge } from './loomd-stdio-bridge-listener'

import type { RemoteCommandChannel } from '../install/remote-install-transport'
import type { SshConnection } from '../../ssh/connection/ssh-connection'
import type {
  PortForwardStartOptions,
  SshPortForwardProvider,
  StartedPortForward
} from '../../ssh/port-forwarding/ssh-port-forward-provider'

export type LoomdStdioBridgeDependencies = {
  resolveBridge: (conn: LoomdHostTransport, port: number) => Promise<LoomdStdioBridge>
  checkBridge: (conn: LoomdHostTransport, bridge: LoomdStdioBridge) => Promise<unknown>
  openChannel: (conn: LoomdHostTransport, bridge: LoomdStdioBridge) => Promise<RemoteCommandChannel>
}

export const LOOMD_STDIO_BRIDGE_DEPENDENCIES: LoomdStdioBridgeDependencies = {
  resolveBridge: resolveLoomdStdioBridge,
  checkBridge: checkLoomdStdioBridge,
  openChannel: openLoomdStdioBridgeChannel
}

export class LoomdStdioBridgePortForwardProvider implements SshPortForwardProvider {
  constructor(
    private readonly dependencies: LoomdStdioBridgeDependencies = LOOMD_STDIO_BRIDGE_DEPENDENCIES
  ) {}

  canHandle(conn: SshConnection): boolean {
    return conn.getClient() !== null || conn.usesSystemSshTransport()
  }

  start(conn: SshConnection, options: PortForwardStartOptions): Promise<StartedPortForward> {
    return startLoomdStdioBridge(conn, options, this.dependencies)
  }
}

export async function startLoomdStdioBridge(
  host: LoomdHostTransport,
  options: PortForwardStartOptions,
  deps: LoomdStdioBridgeDependencies,
  maxChannels?: number
): Promise<StartedPortForward> {
  let bridge: Promise<LoomdStdioBridge> | null = null
  // Retry failed bridge resolution on the next socket.
  const resolveBridge = (): Promise<LoomdStdioBridge> => {
    bridge ??= deps.resolveBridge(host, options.remotePort).catch((error: unknown) => {
      bridge = null
      throw error
    })
    return bridge
  }
  try {
    await deps.checkBridge(host, await resolveBridge())
  } catch (error) {
    if (error instanceof LoomdStdioBridgeUnavailableError) {
      throw error
    }
    // Lost contact does not prove bridge absence; let new sockets resolve it again.
    console.warn('[ssh] Loom stdio bridge check was unverifiable:', error)
  }
  return listenLoomdStdioBridge(
    options,
    async () => {
      const resolved = await resolveBridge()
      return { channel: await deps.openChannel(host, resolved), mode: resolved.mode }
    },
    maxChannels
  )
}
