import { LoomRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { LoomRuntimeService } from '../../runtime/loom-runtime'
import { loomdCandidateUncommitted } from '../host-lifecycle/loomd-supervisor-channel'
import {
  clearDesktopRuntimeFallbackPort,
  loomdWsPortOptions
} from '../serve-startup/loomd-ws-port-policy'
import type { LoomdOptions } from '../serve-startup/loomd-start-contract'
import { resolveLoomdBindHost } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-bind-address'

export function createLoomdRuntimeRpcServer(
  runtime: LoomRuntimeService,
  userDataPath: string,
  options: LoomdOptions
): LoomRuntimeRpcServer {
  clearDesktopRuntimeFallbackPort(userDataPath)
  return new LoomRuntimeRpcServer({
    runtime,
    userDataPath,
    enableWebSocket: true,
    ...loomdWsPortOptions(options.port),
    pinnedBindHost: resolveLoomdBindHost(options.bind),
    serveNetworkSources: {
      allowPublic: options.allowPublic === true,
      refusePublic: options.refusePublic,
      pairingAddress: options.pairingAddress ?? null
    },
    webClientRoot: options.webClientRoot,
    fenceUntilCommitted: loomdCandidateUncommitted()
  })
}
