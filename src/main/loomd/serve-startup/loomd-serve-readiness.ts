import type { ServeReadiness } from '../../server/serve-readiness'
import type { LoomRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { buildServePairingReadiness } from '../../server/serve-pairing-readiness'
import type { LoomdHealth } from '../diagnostics/loomd-health'
import type { LoomdOptions } from './loomd-start-contract'

export async function buildLoomdServeReadiness(input: {
  options: LoomdOptions
  runtimeId: string
  rpc: Pick<LoomRuntimeRpcServer, 'getWebSocketEndpoint' | 'createPairingOffer'>
  collectHealth: () => Promise<LoomdHealth>
}): Promise<ServeReadiness> {
  return {
    runtimeId: input.runtimeId,
    ...(await buildServePairingReadiness(input.options, input.rpc)),
    // WSL CLI reconciliation runs only in desktop launch, so no repair is pending here.
    managedWslCliReconciliation: 'settled',
    // Deployers inspect readiness health to reject hosts whose terminal daemon is unavailable.
    health: await input.collectHealth()
  }
}
