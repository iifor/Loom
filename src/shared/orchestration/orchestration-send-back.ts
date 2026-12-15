/** Payload kind of the audit-only Run message that records one send-back. */
export const ORCHESTRATION_SEND_BACK_KIND = 'send_back'

/** Send-backs a Task gets before the next one asks the user instead. */
export const ORCHESTRATION_SEND_BACK_DEFAULT_MAX_ROUNDS = 2

export type OrchestrationSendBackRecord = {
  kind: typeof ORCHESTRATION_SEND_BACK_KIND
  /** The Task whose check failed, such as a test. */
  fromTaskId: string
  /** The Task whose work was sent back, such as the implementation. */
  toTaskId: string
  round: number
  maxRounds: number
  reason: string
  /** reopened: the target runs again; escalated: over the limit, a decision gate asks the user. */
  outcome: 'reopened' | 'escalated'
  gateId?: string
}

/** Reads a Run message payload as a send-back record, or null for any other message. */
export function parseOrchestrationSendBack(
  payload: string | null | undefined
): OrchestrationSendBackRecord | null {
  if (!payload) {
    return null
  }
  try {
    const value: unknown = JSON.parse(payload)
    if (
      value &&
      typeof value === 'object' &&
      'kind' in value &&
      value.kind === ORCHESTRATION_SEND_BACK_KIND &&
      'toTaskId' in value &&
      typeof value.toTaskId === 'string' &&
      'fromTaskId' in value &&
      typeof value.fromTaskId === 'string'
    ) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: kind and both Task ids are checked; only sendBackTask writes this kind.
      return value as OrchestrationSendBackRecord
    }
  } catch {
    return null
  }
  return null
}
