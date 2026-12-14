import type { DispatchCreator } from '../../../../orchestration/db/dispatch-depth'
import type { RpcCallerScope } from '../../../callers/rpc-caller-scope'
import { dispatchStarterOf } from '../../../../../bots/team-share/dispatch-starter'
import {
  sessionCallerOf,
  type OrchestrationEntryCaller
} from '../../../../orchestration/addressing/orchestration-caller-identity'
import type { LoomRuntimeService } from '../../../../loom-runtime'
import { orchestrationCallerIdentity } from './run-scope'
import { runtimeChatHost } from '../../../../../external-conversations/external-conversation-chat'

/** The creator a new Dispatch or coordinator Run is made from, with whose work it is
 *  (`dispatchStarterOf`), stamped on the row once: the one place a Run's starter is decided. */
export function startingDispatchCreator(
  runtime: LoomRuntimeService,
  callerHandle: string | undefined,
  callerSession: OrchestrationEntryCaller | undefined,
  callerScope: RpcCallerScope | undefined
): DispatchCreator {
  const creator = resolveDispatchCreator(runtime, callerHandle, callerSession)
  return {
    ...creator,
    starter: dispatchStarterOf(runtime, runtime.bots.list(), creator, callerScope)
  }
}

/** Use runtime-attested pane/incarnation for nesting identity; remote attachment matching requires the exact process and params are untrusted. */
export function resolveDispatchCreator(
  runtime: LoomRuntimeService,
  callerHandle: string | undefined,
  callerSession: OrchestrationEntryCaller | undefined
): DispatchCreator {
  if (!callerHandle) {
    // No declared caller resolves no parent; retain legacy Run-binding depth zero.
    return { kind: 'system' }
  }
  const caller = orchestrationCallerIdentity(runtime, {
    handle: callerHandle,
    session: callerSession,
    paneKey: null
  })
  // A chat's workers report where the turn that started them came from.
  const chatSession = sessionCallerOf(callerSession)
  const turnSource =
    chatSession &&
    runtime
      .getExternalConversationSeam()
      ?.conversationTurn(runtimeChatHost(runtime), chatSession.sessionId)
      ? { turnSource: 'connector' as const }
      : {}
  if (caller.terminalHandle === null) {
    // A handle-less session: its Loom session id is its whole identity.
    return caller.loomSessionId
      ? { kind: 'session', loomSessionId: caller.loomSessionId, ...turnSource }
      : { kind: 'system' }
  }
  const authority = runtime.getOrchestrationDispatchAuthority?.(caller.terminalHandle)
  return {
    kind: 'terminal',
    handle: caller.terminalHandle,
    paneKey:
      authority?.paneKey ??
      caller.paneKey ??
      runtime.getTerminalPaneKey(caller.terminalHandle) ??
      undefined,
    processIncarnation: authority?.processIncarnation ?? undefined,
    ...(caller.loomSessionId ? { loomSessionId: caller.loomSessionId } : {}),
    ...turnSource
  }
}
