import type { TuiAgent } from '../agent-launch/catalog/tui-agent'
import type { CopyTranslate } from '../i18n/english-translate'
import {
  COLLABORATION_COORDINATOR_AGENT,
  normalizeCollaborationFlowSettings,
  type CollaborationFlow,
  type CollaborationStage
} from './collaboration-flow'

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

/** The flows a profile starts with, in the translator's language. */
export function builtInCollaborationFlows(t: CopyTranslate): CollaborationFlow[] {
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
      coordination: '',
      stages: [implement, test]
    },
    {
      id: 'frontend',
      name: t('orchestration.flow.frontend', 'Frontend change'),
      description: t(
        'orchestration.flow.frontendDescription',
        'Review the approach first; tests include light and dark screenshots.'
      ),
      coordination: '',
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
      coordination: '',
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
    },
    {
      id: 'stepwise',
      name: t('orchestration.flow.stepwise', 'Step by step'),
      description: t(
        'orchestration.flow.stepwiseDescription',
        'One agent plans and accepts each step; another implements it.'
      ),
      coordination: t(
        'orchestration.flow.stepwiseCoordination',
        'Choose one plan file path and name it in the spec of every task. Create only the Plan task first. When the plan is written, create one Implement step task and one Accept and adjust task for its next step only. After each acceptance passes, read the updated plan and create the two tasks for the next step. Go to the final review only when an acceptance reports that all steps are done.'
      ),
      stages: [
        stage(
          'plan',
          t('orchestration.flow.stage.plan', 'Plan'),
          'antigravity',
          t(
            'orchestration.flow.stage.planInstructions',
            'Read the code and write the plan to the plan file named in the task: ordered steps, each with what to change and its acceptance criteria. Do not write code.'
          ),
          t(
            'orchestration.flow.stage.planDone',
            'The plan file lists ordered steps, each with acceptance criteria'
          )
        ),
        stage(
          'step',
          t('orchestration.flow.stage.step', 'Implement step'),
          'codex',
          t(
            'orchestration.flow.stage.stepInstructions',
            'Do only the step named in the task, as the plan file describes it. Do not start later steps. Run the relevant checks and report the changed files and results.'
          ),
          t(
            'orchestration.flow.stage.stepDone',
            'The checks for this step pass and the changed files are reported'
          )
        ),
        {
          ...stage(
            'accept',
            t('orchestration.flow.stage.acceptStep', 'Accept and adjust'),
            'antigravity',
            t(
              'orchestration.flow.stage.acceptStepInstructions',
              'Verify the step just finished against its acceptance criteria in the plan file. Do not change code. If it fails, list each problem with the steps to reproduce it. If it passes, update the remaining steps in the plan file to match the code as it is now, and end with the next step to do or with "All steps done".'
            ),
            t(
              'orchestration.flow.stage.acceptStepDone',
              'Says pass or fail, and names the next step or says all steps are done'
            ),
            'step'
          ),
          maxSendBacks: 3
        }
      ]
    }
  ]
}

import type {
  CollaborationCapabilityOverrides,
  CustomCollaborationCapability
} from './collaboration-capability-routing'

export type CollaborationFlowChoice = {
  flows: CollaborationFlow[]
  defaultFlow: CollaborationFlow
  /** Set only when the user replaced the built-in coordinator instructions. */
  coordinatorInstructions?: string
  capabilityRouting?: CollaborationCapabilityOverrides
  customCapabilities?: CustomCollaborationCapability[]
}

/** The user's flows, or the built-in ones before any were saved. */
export function readCollaborationFlows(stored: unknown, t: CopyTranslate): CollaborationFlowChoice {
  const settings = normalizeCollaborationFlowSettings(stored)
  const flows =
    settings && settings.flows.length > 0 ? settings.flows : builtInCollaborationFlows(t)
  return {
    flows,
    defaultFlow: flows.find((flow) => flow.id === settings?.defaultFlowId) ?? flows[0],
    coordinatorInstructions: settings?.coordinatorInstructions,
    capabilityRouting: settings?.capabilityRouting,
    customCapabilities: settings?.customCapabilities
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
