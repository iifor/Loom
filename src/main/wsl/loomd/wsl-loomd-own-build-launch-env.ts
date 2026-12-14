import { hostMallocTunablesLaunchEnv } from '../../memory/host-malloc-tunables'
import type { LoomdHostTransport } from '../../managed-server/install/loomd-host-transport'

/** An older slot would leak GLIBC_TUNABLES to user shells, so only this build's own slot gets it. */
export function withOwnBuildLaunchEnv<T extends LoomdHostTransport>(
  conn: T,
  ownBuildVersion: () => string | null
): T {
  const loomdLaunchEnv: LoomdHostTransport['loomdLaunchEnv'] = async (launch) => [
    ...((await conn.loomdLaunchEnv?.(launch)) ?? []),
    ...(launch.fullVersion === ownBuildVersion() ? hostMallocTunablesLaunchEnv() : [])
  ]
  // Delegate rather than spread so prototype methods survive; #private fields would still need explicit forwarding.
  return Object.create(conn, { loomdLaunchEnv: { value: loomdLaunchEnv } })
}
