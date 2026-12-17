import { translate } from '@/i18n/i18n'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import {
  COLLABORATION_COORDINATOR_AGENT,
  type CollaborationFlow
} from '../../../../shared/orchestration/collaboration-flow'
import * as catalog from '../../../../shared/orchestration/collaboration-flow-catalog'

export {
  resolveStageAgent,
  type CollaborationFlowChoice,
  type ResolvedStageAgent
} from '../../../../shared/orchestration/collaboration-flow-catalog'

export function builtInCollaborationFlows(): CollaborationFlow[] {
  return catalog.builtInCollaborationFlows(translate)
}

export function readCollaborationFlows(stored: unknown): catalog.CollaborationFlowChoice {
  return catalog.readCollaborationFlows(stored, translate)
}

export function stageAgentLabel(agent: string): string {
  return agent === COLLABORATION_COORDINATOR_AGENT
    ? translate('orchestration.collab.coordinatorAgent', 'Coordinator')
    : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: unknown ids fall back to a formatted label.
      getAgentLabel(agent as TuiAgent)
}
