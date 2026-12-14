import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import type { LoomdManagedServing } from './loomd-managed-serving'
import { verifyManagedTunnelServing } from './loomd-managed-tunnel'

/** Return unverifiable on failures rather than throwing. */
export function verifyLoomdManagedServing(
  userDataPath: string,
  selector: string
): Promise<LoomdManagedServing> {
  return Promise.resolve()
    .then(async () => verifyManagedTunnelServing(await resolveEnvironment(userDataPath, selector)))
    .catch((error: unknown) => ({ state: 'unverifiable', detail: String(error) }))
}
