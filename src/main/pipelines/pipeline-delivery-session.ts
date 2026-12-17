// The background chat that carries a requirement out: starting it, what it said, stopping it with
// every agent it started.
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { isLoomSessionId } from '../../shared/agent-session/identity/loom-session-address'
import { rootAssistantProse } from '../../shared/agent-session/requests/structured-agent-session-latest-request'
import { structuredAgentSessionTurnFailureLine } from '../../shared/agent-session/requests/structured-agent-session-turn-failure'
import { AGENT_CHAT_PERMISSION_MODE_OPTION_ID } from '../../shared/agent-launch/permissions/agent-chat-permission-mode-option-id'
import { newChatPermissionModeForSettings } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { botTurns } from '../bots/bot-automation-sessions'
import { botChatReads } from '../bots/bot-chat-reads'
import { closeBotSession, botMessageBody } from '../bots/bot-chat-session'
import { requireStructuredHostUnlessShuttingDown } from '../bots/bot-structured-host'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { listRunDispatches } from '../runtime/orchestration/db/runs/run-activity-read'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { sendAgentTurn } from '../runtime/orchestration/turn-delivery/send-agent-turn'
import { stopWorkerAndHelpers } from '../runtime/rpc/methods/orchestration/worker/worker-stop'
import { createBackgroundStructuredAgentSession } from '../runtime/rpc/methods/structured-agent-session-create-background'

/** Claude decides what needs the owner, so it leads every requirement. */
const LEAD_AGENT = 'claude'

export type DeliveryRequest = {
  deliveryId: string
  workspaceKey: string
  title: string
  sessionId: string
  requestId: string
  text: string
}

/** Delivers the request once: into the chat if it exists, else as the message that starts it. Safe to
 *  repeat, since both go by the request's own id. */
export async function sendDeliveryRequest(
  runtime: LoomRuntimeService,
  request: DeliveryRequest
): Promise<void> {
  const { sessionId, requestId, text } = request
  const ensureHost = () => requireStructuredHostUnlessShuttingDown(runtime)
  const host = await ensureHost()
  const callerKey = `pipeline:${request.deliveryId}`
  const body = botMessageBody(text)
  if (host.deps.store.getConversation(sessionId)) {
    const sent = await sendAgentTurn({
      kind: 'structured-session',
      host,
      sessionId,
      callerKey,
      admissionOnly: true,
      turn: {
        body,
        operationId: requestId,
        expectedRuntimeFence: host.deps.store.requireWritableRecord(sessionId).lease.runtimeFence,
        delivery: 'queue'
      }
    })
    if (sent.kind === 'refused') {
      throw new Error(sent.refusal.message)
    }
    return
  }
  const permission = newChatPermissionModeForSettings(
    LEAD_AGENT,
    runtime.requireStore().getSettings()
  )
  const created = await createBackgroundStructuredAgentSession({
    runtime,
    ensureHost,
    caller: { callerKey },
    envelope: {
      sessionId,
      clientOperationId: mintAgentSessionOperationId(Date.now()),
      expectedRuntimeFence: null,
      payloadFingerprint: ''
    },
    worktree: `id:${request.workspaceKey}`,
    agent: LEAD_AGENT,
    ...(permission ? { options: { [AGENT_CHAT_PERMISSION_MODE_OPTION_ID]: permission } } : {}),
    firstMessage: { clientMessageId: requestId, body },
    userConversationName: request.title,
    atRest: true,
    activate: false
  })
  if (!created.ok) {
    throw new Error(created.refusal.message)
  }
}

export type DeliverySessionState =
  | { kind: 'busy' }
  /** It waits on a person: a question, or a permission. */
  | { kind: 'asking' }
  | {
      kind: 'idle'
      /** Everything it said since the request. */
      said: string
      /** When its latest turn ended; null when the request has opened none. */
      turnEndedAt: number | null
      error: string | null
    }

/** Whether the chat waits on a person right now. */
export async function deliverySessionAsks(
  runtime: LoomRuntimeService,
  sessionId: string
): Promise<boolean> {
  if (!botTurns.running(sessionId)) {
    return false
  }
  const host = await requireStructuredHostUnlessShuttingDown(runtime)
  return (host.publishedWork(sessionId)?.actionablePrompts.length ?? 0) > 0
}

export async function readDeliverySession(
  runtime: LoomRuntimeService,
  sessionId: string,
  since: number
): Promise<DeliverySessionState> {
  const host = await requireStructuredHostUnlessShuttingDown(runtime)
  if (!host.deps.store.getConversation(sessionId)) {
    return { kind: 'idle', said: '', turnEndedAt: null, error: null }
  }
  if (botTurns.running(sessionId)) {
    return (await deliverySessionAsks(runtime, sessionId)) ? { kind: 'asking' } : { kind: 'busy' }
  }
  const items = (await botChatReads(runtime).messagesSince(sessionId, since)).filter(
    (item) => item.observedAt >= since
  )
  const turn = items.findLast((item) => item.body.kind === 'turn')
  return {
    kind: 'idle',
    said: items.map(rootAssistantProse).filter(Boolean).join('\n\n'),
    turnEndedAt: turn ? turnEnd(turn) : null,
    error: (turn && structuredAgentSessionTurnFailureLine(items, turn.itemId)) ?? null
  }
}

function turnEnd(item: AgentJournalRenderItem): number {
  return (item.body.kind === 'turn' && item.body.completedAt) || item.observedAt
}

function liveDispatches(runtime: LoomRuntimeService, sessionId: string): string[] {
  const db = runtime.getOrchestrationDb()
  if (!isLoomSessionId(sessionId)) {
    return []
  }
  return db
    .runsBoundToCoordinator({ loomSessionId: sessionId, paneKey: null, terminalHandle: null })
    .flatMap((run) => listRunDispatches(db, run.id))
    .filter(({ status }) => status === 'pending' || status === 'dispatched')
    .map(({ id }) => id)
}

export function deliveryHasWorkers(runtime: LoomRuntimeService, sessionId: string): boolean {
  return liveDispatches(runtime, sessionId).length > 0
}

/** Stops the agents it started, and with `chat` the chat too, so late mail can't wake it again. */
export async function stopDeliverySession(
  runtime: LoomRuntimeService,
  sessionId: string,
  { chat }: { chat: boolean }
): Promise<void> {
  if (chat) {
    await botTurns.stop(sessionId)
  }
  for (const dispatchId of liveDispatches(runtime, sessionId)) {
    await stopWorkerAndHelpers(runtime, dispatchId, undefined).catch((error: unknown) =>
      console.warn('[pipelines] could not stop an agent', error)
    )
  }
  if (chat) {
    await closeBotSession(runtime, sessionId)
  }
}
