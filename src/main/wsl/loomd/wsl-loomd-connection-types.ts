import type { WslHostDeferredUpdate } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import type { PairingOffer } from '../../../shared/remote-runtime/pairing/relay-pairing-offer'
import type { LoomdTunnelIdentity } from '../../managed-server/lifecycle/loomd-managed-tunnel-identity'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { LoomdHostTransport } from '../../managed-server/install/loomd-host-transport'
import type { StartedPortForward } from '../../ssh/port-forwarding/ssh-port-forward-provider'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import type { WslLoomdConnectionStatus } from './wsl-loomd-connection-status'
import type { WslLoomdDeployOptions, WslLoomdLaunch } from './wsl-loomd-launch-contract'
import type { WslLoomdHostTarget } from './wsl-loomd-host-target'
import type { WslLoomdPairingRecovery } from './wsl-loomd-pairing-identity'
import type { WslLoomdStdioBridgeOptions } from './wsl-loomd-stdio-bridge'

/** One open bridge to a distro's loomd, as the connection manager publishes it. */
export type WslLoomdConnection = {
  distro: string
  environmentId: string
  /** The loopback port on this machine the pairing offer points at. */
  localPort: number
  /** loomd's port inside the distro. */
  remotePort: number
  fullVersion: string
  /** loomd's pid inside the distro, from its pid file; null when unreadable. */
  pid: number | null
  /** The Linux account loomd runs as; null when the launch couldn't read it. */
  linuxUser: string | null
  /** The distro's default account when it differs from `linuxUser`. */
  defaultLinuxUser: string | null
  /** loomd's pairing code, with its endpoint rewritten to `ws://127.0.0.1:<localPort>`. */
  pairingOffer: string
  /** An app update the incumbent `fullVersion` is waiting to take (live terminals). */
  deferredUpdate: WslHostDeferredUpdate | null
  close(): Promise<void>
}

export type WslLoomdConnectionDependencies = {
  holder?: WslDistroHolder
  getPairingOffer?: (environmentId: string) => PairingOffer | null | Promise<PairingOffer | null>
  /** The bridge port the host's record saved: rebinding it keeps the pairing across app restarts. */
  recordedLocalPort?: (environmentId: string) => number | null | Promise<number | null>
  deployAndLaunch?: (distro: string, options: WslLoomdDeployOptions) => Promise<WslLoomdLaunch>
  createTransport?: (target: WslLoomdHostTarget) => LoomdHostTransport
  listen?: (
    transport: LoomdHostTransport,
    options: WslLoomdStdioBridgeOptions
  ) => Promise<StartedPortForward>
  verifyIdentity?: (pairingOffer: string, readiness: ServeReadiness) => Promise<LoomdTunnelIdentity>
  /** Re-pairs a refused enrolled token; without it a refusal fails the connect. */
  pairingRecovery?: Omit<WslLoomdPairingRecovery, 'environmentId'>
  /** A connection (re)opened, its offer changed, or its status moved; null once it closed. */
  onChange?: (
    distro: string,
    connection: WslLoomdConnection | null,
    status: WslLoomdConnectionStatus
  ) => void
}
