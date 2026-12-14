// Lost stop answers are unverifiable; only confirmed exit or cancellation releases the fence.
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import {
  cancelRemoteLoomdManagedStop,
  completeRemoteLoomdManagedStop,
  LoomdManagedStopDispatchExpiredError
} from './loomd-managed-remote-stop'
import type { LoomdSlotOptions } from '../activation/loomd-recovery-slot'
import type {
  LoomdDaemonRetirementVerdict,
  LoomdManagedStopRequest
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'
import { errorMessage } from '../../../shared/errors/error-message'

type LoomdDecommissionStopSettlement =
  | { state: 'exited'; retirement: LoomdDaemonRetirementVerdict }
  /** Confirmed cancellation leaves the incumbent serving. */
  | { state: 'withdrawn'; verdict: 'live' | 'unverifiable'; reason: string }
  /** Stop underway or unconfirmed; retain the fence. */
  | { state: 'unsettled'; verdict: 'live' | 'unverifiable'; reason: string }

export async function settleLoomdDecommissionStop(
  options: LoomdSlotOptions,
  request: LoomdManagedStopRequest,
  stillFenced?: () => boolean
): Promise<LoomdDecommissionStopSettlement> {
  let verdict: 'live' | 'unverifiable'
  let reason: string
  try {
    const completion = await completeRemoteLoomdManagedStop(options, request, stillFenced)
    if (completion.verdict === 'exited') {
      // A completion without a recorded outcome proves exit but not retirement.
      return { state: 'exited', retirement: completion.retirement ?? 'unverifiable' }
    }
    verdict = completion.verdict
    reason = `loomd ${request.version} did not exit (${completion.verdict}).`
  } catch (error) {
    if (error instanceof LoomdManagedStopDispatchExpiredError) {
      return { state: 'withdrawn', verdict: 'unverifiable', reason: error.message }
    }
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    verdict = 'unverifiable'
    reason = `The host gave no verifiable stop verdict: ${errorMessage(error)}`
  }
  try {
    const cancellation = await cancelRemoteLoomdManagedStop(options, request)
    if (cancellation.outcome === 'canceled') {
      return {
        state: 'withdrawn',
        verdict,
        reason: `${reason} The stop request was withdrawn; loomd keeps serving.`
      }
    }
    return {
      state: 'unsettled',
      verdict: 'live',
      reason: `${reason} loomd already acted on the request and is still stopping.`
    }
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return {
      state: 'unsettled',
      verdict: 'unverifiable',
      reason: `${reason} Withdrawing the request gave no verifiable answer: ${errorMessage(error)}`
    }
  }
}

/** Completion can publish. Recovery first arbitrates with the listener over an unclaimed intent. */
export async function recoverFencedLoomdStop(
  options: LoomdSlotOptions,
  request: LoomdManagedStopRequest
): Promise<LoomdDecommissionStopSettlement> {
  const cancellation = await cancelRemoteLoomdManagedStop(options, request)
  return cancellation.outcome === 'canceled'
    ? { state: 'withdrawn', verdict: 'live', reason: 'The unclaimed stop was withdrawn.' }
    : settleLoomdDecommissionStop(options, request)
}
