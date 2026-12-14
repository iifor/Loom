import {
  parseLoomSessionAddress,
  type LoomSessionId
} from '../../../../../shared/agent-session/identity/loom-session-address'
import { structuredWorkerLoomSessionIdForIncarnation } from '../../terminal-authority/structured-sessions/structured-worker-identity'
import { canonicalLoomSessionId } from './canonical-loom-session-id'

/** Resolve structured incarnations or chat addresses to bare session ids; PTYs have none. */
export function dispatchAssigneeLoomSessionId(assignee: {
  handle: string
  processIncarnation: string | null | undefined
}): LoomSessionId | null {
  const loomSessionId =
    structuredWorkerLoomSessionIdForIncarnation(assignee.processIncarnation) ??
    parseLoomSessionAddress(assignee.handle)
  return loomSessionId === null ? null : canonicalLoomSessionId(loomSessionId)
}
