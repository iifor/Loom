import { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { orcadCandidateUncommitted } from '../host-lifecycle/orcad-supervisor-channel'
import { clearDesktopRuntimeFallbackPort } from '../serve-startup/orcad-ws-port-policy'

export function createOrcadRuntimeRpcServer(
  runtime: OrcaRuntimeService,
  userDataPath: string
): OrcaRuntimeRpcServer {
  clearDesktopRuntimeFallbackPort(userDataPath)
  return new OrcaRuntimeRpcServer({
    runtime,
    userDataPath,
    fenceUntilCommitted: orcadCandidateUncommitted()
  })
}
