import { useEffect, useState } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'

// Fast while the chat is still working out the request; slow after, to catch a newer Run.
const WAITING_POLL_MS = 3000
const FOUND_POLL_MS = 15000

/** The newest Run the chat with this Loom session id coordinates, or null until it creates one. */
export function useCoordinatorRun(
  runtimeEnvironmentId: string | null | undefined,
  coordinatorSessionId: string | undefined
): string | null {
  const [runId, setRunId] = useState<string | null>(null)

  useEffect(() => {
    if (!coordinatorSessionId) {
      return
    }
    const target = runtimeTargetForOwnerEnvironment(runtimeEnvironmentId ?? null)
    let disposed = false
    let timer: number | undefined
    let found: string | null = null
    const poll = async (): Promise<void> => {
      try {
        const result = await callRuntimeRpc<{ run: { id: string } | null }>(
          target,
          'orchestration.coordinatorSessionRun',
          { session: coordinatorSessionId }
        )
        if (!disposed && result.run && result.run.id !== found) {
          found = result.run.id
          setRunId(found)
        }
      } catch {
        // Hosts without the method keep the waiting view; the chat still works.
      }
      if (!disposed) {
        timer = window.setTimeout(() => void poll(), found ? FOUND_POLL_MS : WAITING_POLL_MS)
      }
    }
    void poll()
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [runtimeEnvironmentId, coordinatorSessionId])

  return runId
}
