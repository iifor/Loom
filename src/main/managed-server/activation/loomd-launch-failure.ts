import { LoomdWindowsLaunchFailedError } from '../install/loomd-remote-launch-windows'
import { LoomdLaunchReadinessError } from './loomd-active-readiness'

/** A launch that ended a run: it never became ready, or the host reported it could not start. */
export function isLoomdLaunchFailure(error: unknown): error is Error {
  return (
    error instanceof LoomdLaunchReadinessError || error instanceof LoomdWindowsLaunchFailedError
  )
}

/** Only a readiness failure had a running loomd, whose death the next loomd will report. */
export function loomdLaunchFailureRanProcess(error: Error): boolean {
  return error instanceof LoomdLaunchReadinessError
}
