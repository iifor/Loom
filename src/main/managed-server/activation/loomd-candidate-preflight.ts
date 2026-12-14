import { errorMessage } from '../../../shared/errors/error-message'
import {
  LoomdPreflightUnansweredError,
  preflightInstalledLoomd
} from '../install/loomd-remote-preflight'

type LoomdCandidatePreflightFailure = {
  // A failed preflight is remembered as host incompatibility; an unanswered one is retried next connect.
  code: 'loomd_candidate_preflight_failed' | 'loomd_candidate_preflight_unanswered'
  failure: string
}

/** Preflight before any stop; asked to, the candidate also names the daemon generations under the served data root. */
export async function preflightLoomdCandidate(
  options: Omit<Parameters<typeof preflightInstalledLoomd>[0], 'probeDaemonsUnder'> & {
    userDataDir: string
  },
  probeDaemons: boolean
): Promise<
  { hostDaemonProtocols: readonly number[] | undefined } | LoomdCandidatePreflightFailure
> {
  try {
    const answer = await preflightInstalledLoomd({
      ...options,
      ...(probeDaemons ? { probeDaemonsUnder: options.userDataDir } : {})
    })
    return { hostDaemonProtocols: answer.liveDaemonProtocols ?? undefined }
  } catch (error) {
    options.signal?.throwIfAborted()
    return {
      code:
        error instanceof LoomdPreflightUnansweredError
          ? 'loomd_candidate_preflight_unanswered'
          : 'loomd_candidate_preflight_failed',
      failure: `Candidate profile preflight failed; the incumbent was not stopped: ${errorMessage(error)}`
    }
  }
}
