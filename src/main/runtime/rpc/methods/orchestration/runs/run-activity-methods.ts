import {
  CoordinatorSessionRunParams,
  DispatchListParams,
  QuestionListParams,
  RunActivitySubscribeParams,
  RunCoordinatorSessionParams,
  RunMessagesParams
} from '../../../../../../shared/rpc-contract/orchestration/orchestration-run-activity-params'
import {
  listRunDispatches,
  listRunQuestions,
  readRunActivityRevision,
  readRunMessagesPage
} from '../../../../orchestration/db/runs/run-activity-read'
import {
  defineOrchestrationMethod,
  defineOrchestrationStreamingMethod
} from '../access/orchestration-method-access'
import { inspectedRunAccess } from '../access/run-access-rules'
import { exposeRun } from './run-receipt'
import { currentRunCoordinatorLoomSessionId } from '../../../../orchestration/db/runs/run-coordinator-loom-session'
import { isLoomSessionId } from '../../../../../../shared/agent-session/identity/loom-session-address'

// Coalesces a burst of writes (a worker report settles several rows) into one revision.
const REVISION_SETTLE_MS = 150

let subscriptionSequence = 0

/** What a Run view reads: every attempt, question and message of one Run, and when it changes. */
export const ORCHESTRATION_RUN_ACTIVITY_METHODS = [
  defineOrchestrationMethod({
    name: 'orchestration.coordinatorSessionRun',
    access: { kind: 'reads', targets: {}, collection: true },
    permission: 'workspace',
    share: 'not-shared',
    params: CoordinatorSessionRunParams,
    handler: ({ session }, { runtime }) => {
      if (!isLoomSessionId(session)) {
        return { run: null }
      }
      const run = runtime
        .getOrchestrationDb()
        .runsBoundToCoordinator({ terminalHandle: null, paneKey: null, loomSessionId: session })[0]
      return { run: run ? exposeRun(run) : null }
    }
  }),
  defineOrchestrationMethod({
    name: 'orchestration.runCoordinatorSession',
    access: { kind: 'reads', targets: { id: 'run' } },
    permission: 'workspace',
    share: 'not-shared',
    params: RunCoordinatorSessionParams,
    // Kept off the Run receipt so agents reading runs never see the chat's session id.
    handler: ({ id }, { runtime }) => {
      const run = runtime.getOrchestrationDb().getRun(id)
      return { session: run ? currentRunCoordinatorLoomSessionId(run) : null }
    }
  }),
  defineOrchestrationMethod({
    name: 'orchestration.dispatchList',
    permission: 'workspace',
    share: 'not-shared',
    params: DispatchListParams,
    access: {
      kind: 'reads',
      caller: 'callerTerminalHandle',
      targets: { run: 'run' },
      collection: true,
      rule: inspectedRunAccess
    },
    handler: (_params, { runtime }, { run }) => {
      const dispatches = listRunDispatches(runtime.getOrchestrationDb(), run.id)
      return { runId: run.id, dispatches, count: dispatches.length }
    }
  }),

  defineOrchestrationMethod({
    name: 'orchestration.questionList',
    permission: 'workspace',
    share: 'not-shared',
    params: QuestionListParams,
    access: {
      kind: 'reads',
      caller: 'callerTerminalHandle',
      targets: { run: 'run' },
      collection: true,
      rule: inspectedRunAccess
    },
    handler: (params, { runtime }, { run }) => {
      const questions = listRunQuestions(runtime.getOrchestrationDb(), run.id, params.status)
      return { runId: run.id, questions, count: questions.length }
    }
  }),

  defineOrchestrationMethod({
    name: 'orchestration.runMessages',
    permission: 'workspace',
    share: 'not-shared',
    params: RunMessagesParams,
    access: {
      kind: 'reads',
      caller: 'callerTerminalHandle',
      targets: { run: 'run' },
      collection: true,
      rule: inspectedRunAccess
    },
    handler: (params, { runtime }, { run }) => ({
      runId: run.id,
      ...readRunMessagesPage(runtime.getOrchestrationDb(), run.id, params.after, params.limit)
    })
  }),

  defineOrchestrationStreamingMethod({
    name: 'orchestration.runActivitySubscribe',
    permission: 'workspace',
    share: 'not-shared',
    params: RunActivitySubscribeParams,
    access: {
      kind: 'reads',
      caller: 'callerTerminalHandle',
      targets: { run: 'run' },
      rule: inspectedRunAccess
    },
    handler: (_params, { runtime, signal, connectionId, requestId }, emit, { run }) =>
      new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve()
          return
        }
        const db = runtime.getOrchestrationDb()
        const key = `run-activity:${connectionId ?? 'local'}:${++subscriptionSequence}`
        let revision = readRunActivityRevision(db, run.id)
        let timer: ReturnType<typeof setTimeout> | undefined
        emit({ type: 'revision', runId: run.id, revision })
        const unsubscribe = db.crewChanges.subscribe(() => {
          timer ??= setTimeout(() => {
            timer = undefined
            const next = readRunActivityRevision(db, run.id)
            if (next !== revision) {
              revision = next
              emit({ type: 'revision', runId: run.id, revision })
            }
          }, REVISION_SETTLE_MS)
        })
        const close = (): void => runtime.cleanupSubscription(key)
        const unwatchClose = db.onClose(close)
        runtime.registerSubscriptionCleanup(
          key,
          () => {
            unsubscribe()
            unwatchClose()
            clearTimeout(timer)
            signal?.removeEventListener('abort', close)
            emit({ type: 'end' })
            resolve()
          },
          connectionId,
          requestId
        )
        signal?.addEventListener('abort', close, { once: true })
      })
  })
]
