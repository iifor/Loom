// Exclusive hard links arbitrate stop versus cancel; cancel cannot succeed once dispatch wins.
import { linkSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  LoomdManagedStopDecisionSchema,
  LoomdManagedStopRequestSchema,
  type LoomdManagedStopDecision,
  type LoomdManagedStopRequest
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'
import { loomdStopReceiptPath, readLoomdStopReceipt } from './loomd-completed-stop-receipt'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'

type LoomdManagedStopDecisionValue = LoomdManagedStopDecision['decision']

export function readLoomdManagedStopDecision(
  request: LoomdManagedStopRequest
): LoomdManagedStopDecisionValue | null {
  return readLoomdStopReceipt(request, 'decision', LoomdManagedStopDecisionSchema)?.decision ?? null
}

export function claimLoomdManagedStopDecision(
  input: LoomdManagedStopRequest,
  decision: LoomdManagedStopDecisionValue
): LoomdManagedStopDecisionValue
export function claimLoomdManagedStopDecision(
  input: LoomdManagedStopRequest,
  decision: LoomdManagedStopDecisionValue,
  mayClaim: () => boolean
): LoomdManagedStopDecisionValue | null
export function claimLoomdManagedStopDecision(
  input: LoomdManagedStopRequest,
  decision: LoomdManagedStopDecisionValue,
  mayClaim?: () => boolean
): LoomdManagedStopDecisionValue | null {
  const request = LoomdManagedStopRequestSchema.parse(input)
  const path = loomdStopReceiptPath(request, 'decision')
  const staged = `${path}.${process.pid}.${randomUUID()}.staged`
  const record: LoomdManagedStopDecision = {
    schemaVersion: 1,
    kind: 'loomd_managed_stop_decision',
    request,
    decision
  }
  if (!writeDurableSecureJsonFile(staged, record)) {
    rmSync(staged, { force: true })
    throw new Error('loomd_managed_stop_decision_permissions_unconfirmed')
  }
  try {
    const canClaim = mayClaim?.() ?? true
    if (canClaim) {
      try {
        linkSync(staged, path)
        return decision
      } catch (error) {
        if (!hasErrorCode(error, 'EEXIST')) {
          throw error
        }
      }
    }
    // Expiration prevents a new claim. A committed decision still owns the stop.
    const standing = readLoomdManagedStopDecision(request)
    if (!standing && canClaim) {
      throw new Error('loomd_managed_stop_decision_unverifiable')
    }
    return standing
  } finally {
    try {
      rmSync(staged, { force: true })
    } catch (error) {
      console.warn('[loomd] could not remove staged managed-stop decision:', error)
    }
  }
}
