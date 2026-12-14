import type { ServeReadiness } from '../../server/serve-readiness'
import type { LoomdManagedStopContext } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'

export type LoomdOptions = {
  port?: number
  json?: boolean
  noPairing?: boolean
  pairingAddress?: string
  grantDesktopControl?: boolean
  /** Print only the ephemeral-VM recipe line. */
  recipeJson?: boolean
  projectRoot?: string
  bind?: string
  /** Accept clients from public addresses, not only localhost, LAN and Tailscale. */
  allowPublic?: boolean
  /** Refuse public addresses even when grandfathered or otherwise accepted. */
  refusePublic?: boolean
  /** Slots have no browser client; loom serve supplies the installed app client. */
  webClientRoot?: string
}

export type LoomdHandle = {
  readiness: ServeReadiness
  managedStop: LoomdManagedStopContext
  stop(): Promise<void>
}
