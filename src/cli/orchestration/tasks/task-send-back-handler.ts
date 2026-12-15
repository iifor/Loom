import type { CommandHandler } from '../../dispatch/dispatch'
import { printResult } from '../../output/command-result-output'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRequiredStringFlag
} from '../../arguments/flags'
import { readTextOrFileFlag } from '../../arguments/command-body-input'
import { callOrchestrationMutation } from '../recovery/mutation-request'
import { resolveCoordinatorTerminalHandle } from '../identity/terminal-identity'
import type { OrchestrationSendBackRecord } from '../../../shared/orchestration/orchestration-send-back'

type TaskSendBackResult = {
  sendBack: OrchestrationSendBackRecord
  task: { id: string; status: string }
  checkTask: { id: string; status: string }
  gate: { id: string; question: string } | null
  next: string
}

export const ORCHESTRATION_TASK_SEND_BACK_HANDLERS: Record<string, CommandHandler> = {
  'orchestration task-send-back': async ({ flags, client, cwd, json }) => {
    const params = {
      task: getRequiredStringFlag(flags, 'task'),
      to: getRequiredStringFlag(flags, 'to'),
      reason: await readTextOrFileFlag(flags, cwd, 'reason', true),
      maxRounds: getOptionalPositiveIntegerFlag(flags, 'max-rounds'),
      run: getOptionalStringFlag(flags, 'run')
    }
    const callerTerminalHandle = await resolveCoordinatorTerminalHandle(flags, cwd, client)
    const result = await callOrchestrationMutation<TaskSendBackResult>(
      client,
      flags,
      'orchestration.taskSendBack',
      { ...params, callerTerminalHandle }
    )
    printResult(result, json, (r) => {
      const head =
        r.sendBack.outcome === 'reopened'
          ? `Sent ${r.task.id} back (round ${r.sendBack.round}/${r.sendBack.maxRounds}); it is ${r.task.status}, ${r.checkTask.id} waits on it.`
          : `Send-back limit reached for ${r.task.id}: opened gate ${r.gate?.id}.`
      return `${head}\nNext: ${r.next}`
    })
  }
}
