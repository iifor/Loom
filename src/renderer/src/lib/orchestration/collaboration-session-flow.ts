import type { CollaborationFlow } from '../../../../shared/orchestration/collaboration-flow'
import { normalizeCollaborationFlowSettings } from '../../../../shared/orchestration/collaboration-flow'

const KEY_PREFIX = 'loom.collaboration.flow:'

function storage(): Storage | null {
  return typeof localStorage === 'undefined' ? null : localStorage
}

/** Remembers the flow a coordinating chat started with, so its collaboration tab shows that flow. */
export function rememberCollaborationSessionFlow(sessionId: string, flow: CollaborationFlow): void {
  try {
    storage()?.setItem(`${KEY_PREFIX}${sessionId}`, JSON.stringify(flow))
  } catch {
    // A full or blocked store only loses the flow panel; the collaboration itself is unaffected.
  }
}

export function readCollaborationSessionFlow(sessionId: string): CollaborationFlow | null {
  try {
    const raw = storage()?.getItem(`${KEY_PREFIX}${sessionId}`)
    if (!raw) {
      return null
    }
    return normalizeCollaborationFlowSettings({ flows: [JSON.parse(raw)] })?.flows[0] ?? null
  } catch {
    return null
  }
}
