import { sendStructuredAgentSessionMessage } from '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender'
import { insertNativeChatComposerDraftText } from '@/components/native-chat/drafts/native-chat-composer-draft-insertion'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'

/** Sends the user's reply as their own message in the coordinating chat; 'draft' when the chat holds sends and it waits in its composer. */
export function sendToCoordinatorChat(input: {
  sessionId: string
  runtimeEnvironmentId: string | null | undefined
  text: string
}): 'sent' | 'draft' {
  const sent = sendStructuredAgentSessionMessage({
    sessionId: input.sessionId,
    target: runtimeTargetForOwnerEnvironment(input.runtimeEnvironmentId ?? null),
    text: input.text,
    delivery: 'queue-if-active'
  })
  if (sent) {
    return 'sent'
  }
  insertNativeChatComposerDraftText(
    structuredAgentSessionDraftScopeKey(input.sessionId),
    input.text
  )
  return 'draft'
}
