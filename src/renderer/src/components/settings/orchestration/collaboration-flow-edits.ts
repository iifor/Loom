import { translate } from '@/i18n/i18n'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  COLLABORATION_COORDINATOR_AGENT,
  type CollaborationFlow,
  type CollaborationFlowSettings,
  type CollaborationStage
} from '../../../../../shared/orchestration/collaboration-flow'
import {
  builtInCollaborationFlows,
  readCollaborationFlows
} from '@/lib/orchestration/collaboration-flows'

const newId = (prefix: string): string => `${prefix}-${createBrowserUuid().slice(0, 8)}`

/** The stored settings with the current flows written out, so the first edit keeps the built-in ones. */
export function materializeFlowSettings(stored: unknown): CollaborationFlowSettings {
  const choice = readCollaborationFlows(stored)
  return {
    flows: choice.flows,
    defaultFlowId: choice.defaultFlow.id,
    coordinatorInstructions: choice.coordinatorInstructions
  }
}

export function newCollaborationStage(): CollaborationStage {
  return {
    id: newId('stage'),
    name: translate('orchestration.flow.newStage', 'New stage'),
    agent: COLLABORATION_COORDINATOR_AGENT,
    fallback: 'coordinator',
    instructions: '',
    doneCriteria: '',
    sendBackTo: null,
    maxSendBacks: 2
  }
}

export function newCollaborationFlow(): CollaborationFlow {
  return {
    id: newId('flow'),
    name: translate('orchestration.flow.newFlow', 'New flow'),
    description: '',
    coordination: '',
    stages: [newCollaborationStage()]
  }
}

export function copyCollaborationFlow(flow: CollaborationFlow): CollaborationFlow {
  const ids = new Map(flow.stages.map((stage) => [stage.id, newId('stage')]))
  return {
    ...flow,
    id: newId('flow'),
    name: translate('orchestration.flow.copyName', '{{name}} copy', { name: flow.name }),
    stages: flow.stages.map((stage) => ({
      ...stage,
      id: ids.get(stage.id) ?? stage.id,
      sendBackTo: stage.sendBackTo ? (ids.get(stage.sendBackTo) ?? null) : null
    }))
  }
}

export function moveStage(
  stages: CollaborationStage[],
  index: number,
  by: -1 | 1
): CollaborationStage[] {
  const target = index + by
  if (target < 0 || target >= stages.length) {
    return stages
  }
  const next = [...stages]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

export function removeStage(stages: CollaborationStage[], id: string): CollaborationStage[] {
  return stages
    .filter((stage) => stage.id !== id)
    .map((stage) => (stage.sendBackTo === id ? { ...stage, sendBackTo: null } : stage))
}

/** Built-in flows the saved settings do not have, by id. */
export function missingBuiltInFlows(flows: readonly CollaborationFlow[]): CollaborationFlow[] {
  const ids = new Set(flows.map((flow) => flow.id))
  return builtInCollaborationFlows().filter((flow) => !ids.has(flow.id))
}

export function upsertFlow(
  settings: CollaborationFlowSettings,
  flow: CollaborationFlow
): CollaborationFlowSettings {
  const exists = settings.flows.some((candidate) => candidate.id === flow.id)
  return {
    ...settings,
    flows: exists
      ? settings.flows.map((candidate) => (candidate.id === flow.id ? flow : candidate))
      : [...settings.flows, flow]
  }
}

export function deleteFlow(
  settings: CollaborationFlowSettings,
  id: string
): CollaborationFlowSettings {
  const flows = settings.flows.filter((flow) => flow.id !== id)
  return {
    ...settings,
    flows,
    defaultFlowId: settings.defaultFlowId === id ? flows[0]?.id : settings.defaultFlowId
  }
}
