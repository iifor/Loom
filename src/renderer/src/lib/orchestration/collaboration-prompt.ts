import { translate } from '@/i18n/i18n'
import type { CollaborationFlow } from '../../../../shared/orchestration/collaboration-flow'
import {
  formatCapabilityRoutingPromptSection,
  type CollaborationCapabilityOverrides,
  type CustomCollaborationCapability
} from '../../../../shared/orchestration/collaboration-capability-routing'
import { wrapCollaborationCoordinatorPrompt } from '../../../../shared/orchestration/collaboration-prompt-envelope'
import { collaborationWorkflowText } from '../../../../shared/orchestration/collaboration-workflow-text'
import { stageAgentLabel } from './collaboration-flows'

/** The coordinator instructions used until the user writes their own in Settings. */
export function defaultCoordinatorInstructions(): string {
  return translate(
    'orchestration.collab.prompt.instructions',
    "You coordinate a Chat-First multi-agent collaboration in this workspace. Keep all user interaction concise inside this chat.\n1. Read the relevant code first. Only ask clarifying questions if a product ambiguity would materially change the plan.\n2. Create the Run and dynamic Task DAG in `pending` state using the Loom orchestration skill (do not dispatch workers yet) so Loom shows the interactive Plan Gate card for one-click model overrides and confirmation, and post a short summary here. Wait once for the user to confirm or tweak the plan.\n3. After the user confirms, dispatch tasks in dependency order (honoring any per-task model overrides from the user). Prefer Type-First handoffs (land shared types/contracts first), run parallel write tasks in isolated worktrees, and assign each task to the best available provider and model.\n4. When a worker asks a question that code or the confirmed plan answers, reply directly. Only open a decision gate when a real product decision is needed, then resolve it with the user's answer.\n5. Once implementation tasks finish, dispatch an independent cross-model Verifier (using a different provider than the implementers when available) to run real checks and review the full diff. Send concrete defects back with `orchestration task-send-back` (up to 2 rounds; escalate via a decision gate if still failing).\n6. Present a concise final Acceptance Summary with the changed files, verification evidence, and ask the user to accept or request targeted changes.\nIf the user sends `[Steer <task>]` or `[Retry <task>]`, apply that instruction to the named task immediately."
  )
}

/** What the coordinator is told with the user's first message in a collaboration. */
export function collaborationCoordinatorPrompt(
  input: {
    flow: CollaborationFlow | null
    available: readonly string[]
    instructions?: string
    capabilityRouting?: CollaborationCapabilityOverrides
    customCapabilities?: readonly CustomCollaborationCapability[]
  },
  request: string
): string {
  const routing = formatCapabilityRoutingPromptSection(
    input.available,
    stageAgentLabel,
    input.capabilityRouting,
    input.customCapabilities
  )
  const workflow =
    input.flow && input.flow.stages.length > 0
      ? collaborationWorkflowText({
          flow: input.flow,
          available: input.available,
          translate,
          agentLabel: stageAgentLabel
        })
      : ''
  const preamble = [
    (input.instructions ?? defaultCoordinatorInstructions()).trim(),
    routing,
    workflow
  ]
    .filter(Boolean)
    .join('\n\n')
  const modeLabel =
    input.flow?.name ?? translate('orchestration.collab.dynamicMode', 'Dynamic plan')
  return wrapCollaborationCoordinatorPrompt(modeLabel, preamble, request)
}
