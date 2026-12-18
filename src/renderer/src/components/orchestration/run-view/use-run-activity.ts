import { useEffect, useState } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { subscribeRuntimeRpc } from '@/runtime/rpc/subscriptions/runtime-rpc-subscribe'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  RunActivitySnapshot,
  RunDispatch,
  RunGate,
  RunInfo,
  RunMessage,
  RunQuestion,
  RunTask
} from './run-activity-types'

const MESSAGE_PAGE = 500
const MAX_MESSAGE_PAGES = 20

export type RunActivityState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; snapshot: RunActivitySnapshot }

async function readMessagesAfter(
  target: RuntimeClientTarget,
  run: string,
  after: number
): Promise<RunMessage[]> {
  const out: RunMessage[] = []
  let cursor = after
  for (let page = 0; page < MAX_MESSAGE_PAGES; page++) {
    const result = await callRuntimeRpc<{
      messages: RunMessage[]
      hasMore: boolean
      nextAfter: number
    }>(target, 'orchestration.runMessages', { run, after: cursor, limit: MESSAGE_PAGE })
    out.push(...result.messages.filter((message) => message.type !== 'heartbeat'))
    cursor = result.nextAfter
    if (!result.hasMore) {
      break
    }
  }
  return out
}

async function readSnapshot(
  target: RuntimeClientTarget,
  run: string,
  previous: RunActivitySnapshot | null
): Promise<RunActivitySnapshot> {
  const lastSequence = previous?.messages.at(-1)?.sequence ?? 0
  const [shown, tasks, dispatches, questions, gates, newMessages] = await Promise.all([
    callRuntimeRpc<{ run: RunInfo }>(target, 'orchestration.runShow', { id: run }),
    callRuntimeRpc<{ tasks: RunTask[] }>(target, 'orchestration.taskList', { run }),
    callRuntimeRpc<{ dispatches: RunDispatch[] }>(target, 'orchestration.dispatchList', { run }),
    callRuntimeRpc<{ questions: RunQuestion[] }>(target, 'orchestration.questionList', { run }),
    callRuntimeRpc<{ gates: RunGate[] }>(target, 'orchestration.gateList', { run }),
    readMessagesAfter(target, run, lastSequence)
  ])
  return {
    run: shown.run,
    tasks: tasks.tasks,
    dispatches: dispatches.dispatches,
    questions: questions.questions,
    gates: gates.gates,
    messages: [...(previous?.messages ?? []), ...newMessages]
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Reads one Run and rereads it whenever the host reports a new activity revision. */
function subscribeRunActivity(
  runtimeEnvironmentId: string | null | undefined,
  runId: string,
  setState: (state: RunActivityState) => void
): () => void {
  const target = runtimeTargetForOwnerEnvironment(runtimeEnvironmentId ?? null)
  let disposed = false
  let latest: RunActivitySnapshot | null = null
  let inFlight = false
  let dirty = false
  let stop: (() => void) | undefined

  const refresh = async (): Promise<void> => {
    if (inFlight) {
      dirty = true
      return
    }
    inFlight = true
    try {
      do {
        dirty = false
        const next = await readSnapshot(target, runId, latest)
        if (disposed) {
          return
        }
        latest = next
        setState({ kind: 'ready', snapshot: next })
      } while (dirty && !disposed)
    } catch (error) {
      if (!disposed && !latest) {
        setState({ kind: 'error', message: errorText(error) })
      }
    } finally {
      inFlight = false
    }
  }

  void refresh()
  // Older hosts lack the stream; the first read still draws the page.
  void subscribeRuntimeRpc(
    target,
    'orchestration.runActivitySubscribe',
    { run: runId },
    {
      onEvent: (value) => {
        if (typeof value === 'object' && value !== null && 'type' in value) {
          if (value.type === 'revision') {
            void refresh()
          }
        }
      },
      onError: () => {},
      onClose: () => {}
    }
  ).then(
    (handle) => {
      if (disposed) {
        handle.unsubscribe()
      } else {
        stop = handle.unsubscribe
      }
    },
    () => {}
  )

  return () => {
    disposed = true
    stop?.()
  }
}

export function useRunActivity(
  runtimeEnvironmentId: string | null | undefined,
  runId: string
): RunActivityState {
  const [state, setState] = useState<RunActivityState>({ kind: 'loading' })

  useEffect(
    () => subscribeRunActivity(runtimeEnvironmentId, runId, setState),
    [runtimeEnvironmentId, runId]
  )

  return state
}
