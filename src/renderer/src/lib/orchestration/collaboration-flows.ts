import { translate } from '@/i18n/i18n'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import {
  COLLABORATION_COORDINATOR_AGENT,
  normalizeCollaborationFlowSettings,
  type CollaborationFlow,
  type CollaborationStage
} from '../../../../shared/orchestration/collaboration-flow'

function stage(
  id: string,
  name: string,
  agent: string,
  instructions: string,
  doneCriteria: string,
  sendBackTo: string | null = null
): CollaborationStage {
  return {
    id,
    name,
    agent,
    fallback: 'coordinator',
    instructions,
    doneCriteria,
    sendBackTo,
    maxSendBacks: 2
  }
}

/** The flows a profile starts with, in the current language. */
export function builtInCollaborationFlows(): CollaborationFlow[] {
  const t = translate
  const implement = stage(
    'implement',
    t('orchestration.flow.stage.implement', 'Implement'),
    'codex',
    t(
      'orchestration.flow.stage.implementInstructions',
      'Change only what the task needs and follow the repository rules. Run the relevant checks and report the changed files and results.'
    ),
    t('orchestration.flow.stage.implementDone', 'Checks pass and the changed files are reported')
  )
  const test = stage(
    'test',
    t('orchestration.flow.stage.test', 'Test'),
    'antigravity',
    t(
      'orchestration.flow.stage.testInstructions',
      'Independently verify the same changes against each acceptance criterion and attach evidence. Do not change code; for each failure give the steps to reproduce it.'
    ),
    t('orchestration.flow.stage.testDone', 'Every acceptance criterion has evidence'),
    'implement'
  )
  return [
    {
      id: 'standard',
      name: t('orchestration.flow.standard', 'Standard'),
      description: t(
        'orchestration.flow.standardDescription',
        'Implement, then test independently.'
      ),
      stages: [implement, test]
    },
    {
      id: 'frontend',
      name: t('orchestration.flow.frontend', 'Frontend change'),
      description: t(
        'orchestration.flow.frontendDescription',
        'Review the approach first; tests include light and dark screenshots.'
      ),
      stages: [
        stage(
          'design',
          t('orchestration.flow.stage.design', 'Approach review'),
          COLLABORATION_COORDINATOR_AGENT,
          t(
            'orchestration.flow.stage.designInstructions',
            'List the components and style files to change and which existing components are reused. Add no new colors or font sizes.'
          ),
          t('orchestration.flow.stage.designDone', 'The approach names every changed file')
        ),
        implement,
        {
          ...test,
          instructions: `${test.instructions} ${t('orchestration.flow.stage.testScreenshots', 'Take one light and one dark screenshot of each changed screen.')}`
        }
      ]
    },
    {
      id: 'bugfix',
      name: t('orchestration.flow.bugfix', 'Bug fix'),
      description: t(
        'orchestration.flow.bugfixDescription',
        'Reproduce first, fix, then retest the reproduction.'
      ),
      stages: [
        stage(
          'reproduce',
          t('orchestration.flow.stage.reproduce', 'Reproduce'),
          'antigravity',
          t(
            'orchestration.flow.stage.reproduceInstructions',
            'Reproduce the bug and write down the exact steps and the observed result. Do not fix it.'
          ),
          t('orchestration.flow.stage.reproduceDone', 'Written steps that reproduce the bug')
        ),
        implement,
        { ...test, name: t('orchestration.flow.stage.retest', 'Retest') }
      ]
    }
  ]
}

export type CollaborationFlowChoice = {
  flows: CollaborationFlow[]
  defaultFlow: CollaborationFlow
  /** Set only when the user replaced the built-in coordinator instructions. */
  coordinatorInstructions?: string
}

/** The user's flows, or the built-in ones before any were saved. */
export function readCollaborationFlows(stored: unknown): CollaborationFlowChoice {
  const settings = normalizeCollaborationFlowSettings(stored)
  const flows = settings && settings.flows.length > 0 ? settings.flows : builtInCollaborationFlows()
  return {
    flows,
    defaultFlow: flows.find((flow) => flow.id === settings?.defaultFlowId) ?? flows[0],
    coordinatorInstructions: settings?.coordinatorInstructions
  }
}

/** Who actually does a stage: its agent if installed, else the coordinator or nobody (stop). */
export type ResolvedStageAgent =
  | { kind: 'agent'; agent: TuiAgent }
  | { kind: 'coordinator'; missing?: string }
  | { kind: 'stop'; missing: string }

export function resolveStageAgent(
  stage: CollaborationStage,
  available: readonly string[]
): ResolvedStageAgent {
  if (stage.agent === COLLABORATION_COORDINATOR_AGENT) {
    return { kind: 'coordinator' }
  }
  if (available.includes(stage.agent)) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the id is one of the detected TuiAgents.
    return { kind: 'agent', agent: stage.agent as TuiAgent }
  }
  return stage.fallback === 'stop'
    ? { kind: 'stop', missing: stage.agent }
    : { kind: 'coordinator', missing: stage.agent }
}

export function stageAgentLabel(agent: string): string {
  return agent === COLLABORATION_COORDINATOR_AGENT
    ? translate('orchestration.collab.coordinatorAgent', 'Coordinator')
    : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: unknown ids fall back to a formatted label.
      getAgentLabel(agent as TuiAgent)
}
