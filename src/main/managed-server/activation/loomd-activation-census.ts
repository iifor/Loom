/** Which census an activation may plan on, and when it asks the candidate which daemons are alive. */
import type { LoomdDeployOptions } from '../install/loomd-remote-deploy'
import type { LoomdActivationRecord } from './loomd-activation-record'
import { planLoomdUpdate, type LoomdUpdateForce } from './loomd-update-plan'
import {
  isAnsweredLoomdTerminalCensus,
  type LoomdTerminalCensus,
  UNVERIFIABLE_LOOMD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import {
  censusNeedsHostDaemonProtocols,
  CURRENT_LOOMD_DAEMON_PROTOCOL
} from './loomd-daemon-protocol-crossing'

export type LoomdUpdatePlan = ReturnType<typeof planLoomdUpdate>

export function countedLockedRecord(
  options: Pick<LoomdDeployOptions, 'censusRecord'>,
  record: LoomdActivationRecord
): boolean {
  const counted = options.censusRecord
  return (
    !counted || (counted.active === record.active && counted.activatedAt === record.activatedAt)
  )
}

/** A census of another incumbent cannot authorize stopping this one. */
export function censusForLockedRecord(
  options: Pick<LoomdDeployOptions, 'censusRecord' | 'census'>,
  record: LoomdActivationRecord
): LoomdTerminalCensus {
  return countedLockedRecord(options, record) ? options.census : UNVERIFIABLE_LOOMD_TERMINAL_CENSUS
}

/** Old hosts cannot name mixed generations, nor a dead daemon count sessions; the candidate can. */
export function asksCandidateForLiveDaemons(
  census: LoomdTerminalCensus,
  force: LoomdUpdateForce | undefined
): boolean {
  // Only full force probes an uncounted census: a failed probe must not mark a deferred host incompatible.
  return (
    censusNeedsHostDaemonProtocols(census) ||
    // A stopped incumbent leaves only daemons to rule out, and only the candidate can (#52171).
    census.incumbentStopped === true ||
    (force === true && census.liveSessions === null && isAnsweredLoomdTerminalCensus(census))
  )
}

/** Whether a deferral may still clear once the candidate names the live daemons. */
export function awaitsCandidateDaemonProbe(
  census: LoomdTerminalCensus,
  plan: LoomdUpdatePlan,
  asksCandidate: boolean
): boolean {
  return (
    asksCandidate &&
    plan.action === 'defer' &&
    (plan.code === 'loomd_update_daemon_protocol_unverifiable' || census.incumbentStopped === true)
  )
}

export function loomdUpdatePlanner(
  record: LoomdActivationRecord,
  candidateVersion: string,
  force: LoomdUpdateForce | undefined
): (census: LoomdTerminalCensus, hostDaemonProtocols?: readonly number[]) => LoomdUpdatePlan {
  return (census, hostDaemonProtocols) =>
    planLoomdUpdate({
      record,
      candidateVersion,
      census,
      candidateDaemonProtocol: CURRENT_LOOMD_DAEMON_PROTOCOL,
      ...(hostDaemonProtocols ? { hostDaemonProtocols } : {}),
      ...(force !== undefined ? { force } : {})
    })
}
