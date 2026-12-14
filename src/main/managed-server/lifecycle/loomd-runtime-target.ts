import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { resolveLoomdDeploymentTargetFacts } from '../install/loomd-deployment-target'
import { LoomdHostUnsupportedError } from '../../loomd/diagnostics/loomd-host-unavailable'
import type { LoomdHostTransport } from '../install/loomd-host-transport'
import { pinnedRuntimeTargetForHost } from '../install/pinned-runtime-host-target'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

/** Lets a caller that knows the host kind add its own fix; the message is the one SSH shows. */
export class LoomdHostGlibcUnsupportedError extends LoomdHostUnsupportedError {
  constructor(target: string, glibc: string) {
    super(`No Loom runtime supports ${target} with glibc ${glibc}.`)
  }
}

export async function resolveLoomdRuntimeTarget(options: {
  conn: LoomdHostTransport
  host: RemoteHostPlatform
  signal?: AbortSignal
  exec?: (command: string) => Promise<string>
}): Promise<NodeRuntimeTarget> {
  const facts = await resolveLoomdDeploymentTargetFacts(options)
  const target = pinnedRuntimeTargetForHost(facts)
  if (!target) {
    const glibc = facts.glibc ? `${facts.glibc.major}.${facts.glibc.minor}` : 'unknown'
    throw new LoomdHostGlibcUnsupportedError(facts.target, glibc)
  }
  return target
}
