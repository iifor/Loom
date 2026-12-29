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

const RUN_KEY_PREFIX = 'loom.collaboration.run-flow:'

/** Keeps a Run's flow under its own id, so opening it from history shows the same steps. */
export function rememberCollaborationRunFlow(runId: string, flow: CollaborationFlow): void {
  try {
    storage()?.setItem(`${RUN_KEY_PREFIX}${runId}`, JSON.stringify(flow))
  } catch {
    // Without it the Run shows one step for all of its work.
  }
}

export function readCollaborationRunFlow(runId: string): CollaborationFlow | null {
  return readStoredFlow(`${RUN_KEY_PREFIX}${runId}`)
}

const RUN_ACCEPTED_KEY_PREFIX = 'loom.collaboration.run-accepted:'

/** Remembers the completed-task signature the user accepted, so reopening the tab stays done until new work runs. */
export function rememberCollaborationRunAccepted(runId: string, signature: string): void {
  try {
    storage()?.setItem(`${RUN_ACCEPTED_KEY_PREFIX}${runId}`, signature)
  } catch {
    // A full or blocked store only shows the verify card again on reopen.
  }
}

export function readCollaborationRunAccepted(runId: string): string | null {
  try {
    return storage()?.getItem(`${RUN_ACCEPTED_KEY_PREFIX}${runId}`) ?? null
  } catch {
    return null
  }
}

export function readCollaborationSessionFlow(sessionId: string): CollaborationFlow | null {
  return readStoredFlow(`${KEY_PREFIX}${sessionId}`)
}

function readStoredFlow(key: string): CollaborationFlow | null {
  try {
    const raw = storage()?.getItem(key)
    if (!raw) {
      return null
    }
    return normalizeCollaborationFlowSettings({ flows: [JSON.parse(raw)] })?.flows[0] ?? null
  } catch {
    return null
  }
}

const SENT_GATES_PREFIX = 'loom.collaboration.sent-gates:'

export function readSentGates(scope: string): Record<string, 'sent'> {
  try {
    const keys: unknown = JSON.parse(storage()?.getItem(SENT_GATES_PREFIX + scope) ?? '[]')
    if (Array.isArray(keys)) {
      return Object.fromEntries(
        keys
          .filter((key) => typeof key === 'string' && key.startsWith('gate:'))
          .map((key) => [key, 'sent' as const])
      )
    }
  } catch {
    // Unreadable receipts must not hide questions.
  }
  return {}
}

export function rememberSentGate(scope: string, key: string): void {
  try {
    const keys = Object.keys({ ...readSentGates(scope), [key]: 'sent' })
    storage()?.setItem(SENT_GATES_PREFIX + scope, JSON.stringify(keys))
  } catch {
    // The mounted view still tracks delivery when storage is unavailable.
  }
}

const pendingSessions = new Set<string>()
const pendingListeners = new Set<() => void>()

function emitPendingSessions(): void {
  for (const listener of pendingListeners) {
    listener()
  }
}

export function markCollaborationSessionPending(sessionId: string): void {
  if (!pendingSessions.has(sessionId)) {
    pendingSessions.add(sessionId)
    emitPendingSessions()
  }
}

export function isCollaborationSessionPending(sessionId: string): boolean {
  return pendingSessions.has(sessionId)
}

export function subscribeCollaborationSessionPending(listener: () => void): () => void {
  pendingListeners.add(listener)
  return () => {
    pendingListeners.delete(listener)
  }
}
