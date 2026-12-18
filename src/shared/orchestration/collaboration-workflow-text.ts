import type { CopyTranslate } from '../i18n/english-translate'
import type { CollaborationFlow, CollaborationStage } from './collaboration-flow'
import { resolveStageAgent } from './collaboration-flow-catalog'

export type CollaborationWorkflowInput = {
  flow: CollaborationFlow
  /** Agents installed where the work runs. */
  available: readonly string[]
  translate: CopyTranslate
  agentLabel: (agent: string) => string
}

function stageOwner(stage: CollaborationStage, input: CollaborationWorkflowInput): string {
  const { available, translate, agentLabel } = input
  const who = resolveStageAgent(stage, available)
  if (who.kind === 'agent') {
    return `${agentLabel(who.agent)} (${who.agent})`
  }
  if (who.kind === 'stop') {
    return translate(
      'orchestration.collab.prompt.agentMissingStop',
      '{{agent}}, which is not installed: stop and tell the user before this stage',
      { agent: agentLabel(who.missing) }
    )
  }
  return who.missing
    ? translate(
        'orchestration.collab.prompt.agentMissingSelf',
        'you ({{agent}} is not installed)',
        {
          agent: agentLabel(who.missing)
        }
      )
    : translate('orchestration.collab.prompt.agentSelf', 'you')
}

function stageLines(input: CollaborationWorkflowInput): string[] {
  const { flow, translate } = input
  return flow.stages.map((stage, index) => {
    const target = flow.stages.find((candidate) => candidate.id === stage.sendBackTo)
    const lines = [
      `${index + 1}. ${stage.name} — ${stageOwner(stage, input)}`,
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

/** The stages in order, who does each, where a failed check sends the work back, and how to run them. */
export function collaborationWorkflowText(input: CollaborationWorkflowInput): string {
  return [
    input.translate(
      'orchestration.collab.prompt.workflow',
      'Workflow "{{name}}", after the requirement is confirmed:',
      { name: input.flow.name }
    ),
    ...stageLines(input),
    input.flow.coordination.trim() &&
      `${input.translate('orchestration.collab.prompt.flowCoordination', 'How to run this workflow:')} ${input.flow.coordination.trim()}`,
    input.flow.stages[0] &&
      input.translate(
        'orchestration.collab.prompt.stageTitles',
        'Start each task title with its stage name in square brackets, such as "[{{stage}}] …", so the collaboration view can tell which stage it belongs to.',
        { stage: input.flow.stages[0].name }
      )
  ]
    .filter(Boolean)
    .join('\n')
}
