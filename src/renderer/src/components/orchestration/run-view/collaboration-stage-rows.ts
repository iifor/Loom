import type { Translate } from '@/i18n/use-translate'
import type { CollaborationFlow } from '../../../../../shared/orchestration/collaboration-flow'
import { resolveStageAgent, stageAgentLabel } from '@/lib/orchestration/collaboration-flows'
import type { CollaborationStageRow } from './CollaborationPreRunView'
import { planStepLabel } from './run-steps-model'

/** A flow as the collaboration tab lists it, step for step with its stepper: intake, plan, stages with who really does each, acceptance. */
export function collaborationStageRows(
  flow: CollaborationFlow,
  available: readonly string[],
  t: Translate
): CollaborationStageRow[] {
  const coordinator = t('orchestration.collab.thisChat', 'This chat')
  const stages = flow.stages.map((stage): CollaborationStageRow => {
    const who = resolveStageAgent(stage, available)
    const target = flow.stages.find((candidate) => candidate.id === stage.sendBackTo)
    return {
      key: stage.id,
      name: stage.name,
      agent:
        who.kind === 'agent'
          ? stageAgentLabel(who.agent)
          : who.kind === 'coordinator'
            ? coordinator
            : stageAgentLabel(who.missing),
      note:
        who.kind === 'coordinator' && who.missing
          ? t(
              'orchestration.collab.missingSelf',
              '{{agent}} is not installed, so this chat does it',
              {
                agent: stageAgentLabel(who.missing)
              }
            )
          : who.kind === 'stop'
            ? t(
                'orchestration.collab.missingStop',
                '{{agent}} is not installed; the coordinator will ask you',
                {
                  agent: stageAgentLabel(who.missing)
                }
              )
            : undefined,
      instructions: stage.instructions,
      doneCriteria: stage.doneCriteria,
      sendBack: target
        ? t(
            'orchestration.collab.sendBackRule',
            'On failure: send "{{stage}}" back, at most {{count}} times',
            {
              stage: target.name,
              count: stage.maxSendBacks
            }
          )
        : undefined
    }
  })
  return [
    {
      key: 'intake',
      name: t('orchestration.run.step.intake', 'Confirm request'),
      agent: coordinator,
      fixed: true
    },
    { key: 'plan', name: planStepLabel(t), agent: coordinator, fixed: true },
    ...stages,
    {
      key: 'accept',
      name: t('orchestration.run.step.accept', 'Accept'),
      agent: coordinator,
      fixed: true
    }
  ]
}
