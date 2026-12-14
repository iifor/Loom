import { rmSync } from 'node:fs'
import type {
  LoomdManagedStopCancellation,
  LoomdManagedStopRequest
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'
import { claimLoomdManagedStopDecision } from './loomd-managed-stop-decision'
import {
  loomdManagedStopRequestPath,
  readLoomdManagedStopRequest
} from './loomd-managed-stop-request'

/** Dispatched stops cannot be canceled; their completion verdict remains authoritative. */
export function cancelLoomdManagedStop(
  request: LoomdManagedStopRequest,
  standingCancellation: 'canceled' | null = null
): LoomdManagedStopCancellation['outcome'] {
  const outcome = standingCancellation ?? claimLoomdManagedStopDecision(request, 'canceled')
  if (outcome === 'canceled') {
    withdrawLoomdManagedStopRequest(request)
  }
  return outcome
}

export function withdrawLoomdManagedStopRequest(request: LoomdManagedStopRequest): void {
  const path = loomdManagedStopRequestPath(request.instance)
  try {
    if (readLoomdManagedStopRequest(path).transactionId === request.transactionId) {
      rmSync(path, { force: true })
    }
  } catch {
    // The persisted decision fences this transaction even if its request is gone.
  }
}
