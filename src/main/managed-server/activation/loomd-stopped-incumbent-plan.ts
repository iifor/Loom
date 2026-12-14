/** Plans an update past an incumbent loomd proven not running (#52171): only daemons can hold terminals then. */
import type { LoomdTerminalCensus } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import {
  describeDaemonProtocols,
  loomdBuildCanAttachDaemon,
  type LoomdDaemonProtocolFacts
} from './loomd-daemon-protocol-crossing'
import type { LoomdUpdateDecision, LoomdUpdateForce } from './loomd-update-plan'

export function planPastStoppedIncumbent(input: {
  census: LoomdTerminalCensus
  candidateVersion: string
  candidateDaemonProtocol: LoomdDaemonProtocolFacts
  hostDaemonProtocols?: readonly number[]
  force?: LoomdUpdateForce
}): LoomdUpdateDecision {
  const because = input.census.unansweredBecause ?? 'The current loomd is not running.'
  const daemons = input.hostDaemonProtocols
  if (daemons === undefined) {
    return {
      action: 'defer',
      code: 'loomd_update_terminal_census_unavailable',
      reason:
        `${because} Loom could not check whether a terminal daemon is still running, so this ` +
        'update cannot tell whether work is running on the host. Retry.'
    }
  }
  if (daemons.length === 0) {
    return {
      action: 'proceed',
      preservesLiveDaemon: false,
      notes: [
        'The current loomd is not running and no terminal daemon is running, so the update ' +
          'ends nothing.'
      ]
    }
  }
  const unattachable = daemons.filter(
    (protocol) => !loomdBuildCanAttachDaemon(input.candidateDaemonProtocol, protocol)
  )
  if (unattachable.length > 0) {
    return {
      action: 'defer',
      code: 'loomd_update_strands_live_terminals',
      reason:
        `${because} A terminal daemon on this host speaks ${describeDaemonProtocols(unattachable)}, ` +
        `which loomd ${input.candidateVersion} cannot attach to. Updating now would leave any ` +
        'terminals or kept chats it runs unreachable. Update when they have finished.'
    }
  }
  // Either force passes: with loomd stopped nothing runs in-process, and the kept daemon's terminals survive.
  if (!input.force) {
    return {
      action: 'defer',
      code: 'loomd_update_terminal_census_unavailable',
      forceable: true,
      reason:
        `${because} A terminal daemon is still running, and with loomd stopped nothing can ` +
        'count its terminals. Retry, or force the update: the daemon and its terminals are kept.'
    }
  }
  return {
    action: 'proceed',
    // The candidate can attach the daemon, so its uncounted terminals stay alive across the start.
    preservesLiveDaemon: true,
    notes: [
      'Forced while the current loomd is not running and a terminal daemon is. The daemon is ' +
        'kept, and the outgoing version directory stays pinned against GC.'
    ]
  }
}
