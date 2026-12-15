import { defineOrchestrationMethod } from '../access/orchestration-method-access'
import { coordinatedRunAccess } from '../access/run-access-rules'
import { sendBackTask } from '../../../../orchestration/db/tasks/task-send-back'
import { TaskSendBackParams } from '../../../../../../shared/rpc-contract/orchestration/orchestration-send-back-params'
import { ORCHESTRATION_SEND_BACK_DEFAULT_MAX_ROUNDS } from '../../../../../../shared/orchestration/orchestration-send-back'

export const ORCHESTRATION_TASK_SEND_BACK_METHODS = [
  defineOrchestrationMethod({
    name: 'orchestration.taskSendBack',
    permission: 'workspace',
    share: 'not-shared',
    params: TaskSendBackParams,
    access: {
      kind: 'writes',
      caller: 'callerTerminalHandle',
      targets: { task: 'task', to: 'task', run: 'run' },
      rule: (input) => ({ ...coordinatedRunAccess(input), caller: input.caller })
    },
    handler: (params, { runtime, recordMutationReceipt }, { run, caller }) => {
      const outcome = sendBackTask(runtime.getOrchestrationDb(), {
        fromTaskId: params.task,
        toTaskId: params.to,
        reason: params.reason,
        maxRounds: params.maxRounds ?? ORCHESTRATION_SEND_BACK_DEFAULT_MAX_ROUNDS,
        coordinator: caller ?? `run:${run.id}`,
        runId: run.id
      })
      const receipt = {
        sendBack: outcome.record,
        task: outcome.to,
        checkTask: outcome.from,
        gate: outcome.gate ?? null,
        next:
          outcome.record.outcome === 'reopened'
            ? `Start a worker for Task ${outcome.to.id} (it is ${outcome.to.status}); Task ${outcome.from.id} runs again after it completes.`
            : `Ask the user the question of gate ${outcome.gate?.id}, then resolve it with their answer.`
      }
      recordMutationReceipt?.(receipt)
      return receipt
    }
  })
]
