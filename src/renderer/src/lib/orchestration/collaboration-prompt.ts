import { translate } from '@/i18n/i18n'
import type { CollaborationFlow } from '../../../../shared/orchestration/collaboration-flow'
import { resolveStageAgent, stageAgentLabel } from './collaboration-flows'

/** The coordinator instructions used until the user writes their own in Settings. */
export function defaultCoordinatorInstructions(): string {
  return translate(
    'orchestration.collab.prompt.instructions',
    "You coordinate a Loom multi-agent collaboration in the current workspace. The user only states the request and verifies the result; handle everything else with the other agents.\n1. Understand the request first: read the relevant code, and ask the user clarifying questions in this chat, one at a time, only where the answer changes the work.\n2. Then write a requirement summary with three parts (Do, Do not, Acceptance criteria) and wait for the user to confirm it. Change it if they ask.\n3. Only after the user confirms, use the Loom orchestration skill: create the run with the confirmed requirement as its objective, split it into tasks that follow the workflow below in order, and post the plan here. Wait for the user to say start.\n4. Put each stage's instructions and done criteria into the spec of its tasks and start them with that stage's agent. A stage marked for you is yours to do.\n5. When a stage finds that earlier work fails, send that work back with `orchestration task-send-back` to the stage the workflow names, with its limit as --max-rounds. Past the limit Loom opens a decision gate: ask the user here and resolve it with their answer.\n6. Questions from other agents come to you. Answer them yourself when the confirmed requirement or the code decides them. When one is a product decision the requirement does not cover, record it as a decision gate on that task, ask the user here, and resolve the gate with their answer.\n7. Stop and ask the user when agents still disagree after 3 rounds or when the work would go beyond the confirmed requirement.\n8. Finally review the whole diff, report against each acceptance criterion, and ask the user to verify.\nIf the user asks to change the workflow or who does a stage, follow that for this collaboration."
  )
}

function stageOwner(stage: CollaborationFlow['stages'][number], available: readonly string[]) {
  const who = resolveStageAgent(stage, available)
  if (who.kind === 'agent') {
    return `${stageAgentLabel(who.agent)} (${who.agent})`
  }
  if (who.kind === 'stop') {
    return translate(
      'orchestration.collab.prompt.agentMissingStop',
      '{{agent}}, which is not installed: stop and tell the user before this stage',
      { agent: stageAgentLabel(who.missing) }
    )
  }
  return who.missing
    ? translate(
        'orchestration.collab.prompt.agentMissingSelf',
        'you ({{agent}} is not installed)',
        {
          agent: stageAgentLabel(who.missing)
        }
      )
    : translate('orchestration.collab.prompt.agentSelf', 'you')
}

function stageLines(flow: CollaborationFlow, available: readonly string[]): string[] {
  return flow.stages.map((stage, index) => {
    const target = flow.stages.find((candidate) => candidate.id === stage.sendBackTo)
    const lines = [
      `${index + 1}. ${stage.name} — ${stageOwner(stage, available)}`,
      stage.instructions.trim() &&
        `   ${translate('orchestration.collab.prompt.stageInstructions', 'Instructions:')} ${stage.instructions.trim()}`,
      stage.doneCriteria.trim() &&
        `   ${translate('orchestration.collab.prompt.stageDone', 'Done when:')} ${stage.doneCriteria.trim()}`,
      target &&
        `   ${translate(
          'orchestration.collab.prompt.stageSendBack',
          'If it finds problems: send the work of "{{stage}}" back, at most {{count}} times.',
          { stage: target.name, count: stage.maxSendBacks }
        )}`
    ]
    return lines.filter(Boolean).join('\n')
  })
}

/** What the coordinator is told with the user's first message in a collaboration. */
export function collaborationCoordinatorPrompt(
  input: { flow: CollaborationFlow; available: readonly string[]; instructions?: string },
  request: string
): string {
  const workflow = [
    translate(
      'orchestration.collab.prompt.workflow',
      'Workflow "{{name}}", after the requirement is confirmed:',
      { name: input.flow.name }
    ),
    ...stageLines(input.flow, input.available)
  ].join('\n')
  return [
    (input.instructions ?? defaultCoordinatorInstructions()).trim(),
    workflow,
    `${translate('orchestration.collab.prompt.request', 'Request:')}\n${request.trim()}`
  ].join('\n\n')
}
