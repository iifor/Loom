import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import type { NativeChatStructuredComposerTransport } from './native-chat-structured-composer-transport'

// User admission owns reveal; draft consumption belongs only to draft submission.
export function completeNativeChatStructuredUserAction(
  _agent: AgentType,
  _transport: NativeChatStructuredComposerTransport,
  reveal: (() => void) | undefined
): void {
  reveal?.()
}
