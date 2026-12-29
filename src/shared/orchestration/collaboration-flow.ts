import {
  normalizeCollaborationCapabilityOverrides,
  normalizeCustomCollaborationCapabilities,
  type CollaborationCapabilityOverrides,
  type CustomCollaborationCapability
} from './collaboration-capability-routing'

/** Stage agent meaning the coordinating chat does the stage itself. */
export const COLLABORATION_COORDINATOR_AGENT = 'coordinator'

export type CollaborationStage = {
  id: string
  name: string
  /** A Loom agent id, or COLLABORATION_COORDINATOR_AGENT. */
  agent: string
  /** When the agent is not installed: the coordinator does the stage, or it stops and asks. */
  fallback: 'coordinator' | 'stop'
  /** Sent to the stage's agent in the spec of each of its Tasks. */
  instructions: string
  doneCriteria: string
  /** Id of the stage whose work is sent back when this stage's check fails. */
  sendBackTo: string | null
  maxSendBacks: number
}

/** Requirement intake comes first and acceptance last; both are the coordinator's and are not stages. */
export type CollaborationFlow = {
  id: string
  name: string
  description: string
  /** Told to the coordinator only: how to run the stages, such as repeating some per step. */
  coordination: string
  stages: CollaborationStage[]
}

export type CollaborationFlowSettings = {
  flows: CollaborationFlow[]
  defaultFlowId?: string
  /** Replaces the built-in coordinator instructions; the workflow and request are always appended. */
  coordinatorInstructions?: string
  /** Preferred agent/model overrides per built-in collaboration capability; absent keys use built-in defaults. */
  capabilityRouting?: CollaborationCapabilityOverrides
  /** User-defined collaboration capabilities (e.g. image, video, audio) with optional agent/model targets. */
  customCapabilities?: CustomCollaborationCapability[]
}

const MAX_SEND_BACKS = 9

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function normalizeStage(value: unknown): CollaborationStage | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const stage: Record<string, unknown> = { ...value }
  const id = text(stage.id)
  const name = text(stage.name).trim()
  if (!id || !name) {
    return null
  }
  const rounds = typeof stage.maxSendBacks === 'number' ? Math.floor(stage.maxSendBacks) : 2
  return {
    id,
    name,
    agent: text(stage.agent, COLLABORATION_COORDINATOR_AGENT) || COLLABORATION_COORDINATOR_AGENT,
    fallback: stage.fallback === 'stop' ? 'stop' : 'coordinator',
    instructions: text(stage.instructions),
    doneCriteria: text(stage.doneCriteria),
    sendBackTo: typeof stage.sendBackTo === 'string' && stage.sendBackTo ? stage.sendBackTo : null,
    maxSendBacks: Math.min(MAX_SEND_BACKS, Math.max(1, rounds))
  }
}

function normalizeFlow(value: unknown): CollaborationFlow | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const flow: Record<string, unknown> = { ...value }
  const id = text(flow.id)
  const name = text(flow.name).trim()
  if (!id || !name) {
    return null
  }
  const stages = (Array.isArray(flow.stages) ? flow.stages : []).flatMap(
    (stage) => normalizeStage(stage) ?? []
  )
  const ids = new Set(stages.map((stage) => stage.id))
  return {
    id,
    name,
    description: text(flow.description),
    coordination: text(flow.coordination),
    // A send-back target that was deleted no longer applies.
    stages: stages.map((stage) =>
      stage.sendBackTo && !ids.has(stage.sendBackTo) ? { ...stage, sendBackTo: null } : stage
    )
  }
}

/** Stored settings as written by any Loom version; undefined means use the built-in flows. */
export function normalizeCollaborationFlowSettings(
  value: unknown
): CollaborationFlowSettings | undefined {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const settings: Record<string, unknown> = { ...value }
  const flows = (Array.isArray(settings.flows) ? settings.flows : []).flatMap(
    (flow) => normalizeFlow(flow) ?? []
  )
  const instructions = text(settings.coordinatorInstructions).trim()
  const capabilityRouting = normalizeCollaborationCapabilityOverrides(settings.capabilityRouting)
  const customCapabilities = normalizeCustomCollaborationCapabilities(settings.customCapabilities)
  if (flows.length === 0 && !instructions && !capabilityRouting && !customCapabilities) {
    return undefined
  }
  return {
    flows,
    defaultFlowId: text(settings.defaultFlowId) || undefined,
    coordinatorInstructions: instructions || undefined,
    capabilityRouting,
    customCapabilities
  }
}
