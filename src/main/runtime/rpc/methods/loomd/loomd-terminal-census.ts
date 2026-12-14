import type { z } from 'zod'
import { defineMethod } from '../../core'
import type { LoomRuntimeService } from '../../../loom-runtime'
import {
  LOOMD_TERMINAL_CENSUS_METHOD,
  LoomdTerminalCensusParamsSchema,
  type LoomdTerminalCensus
} from '../../../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'

const UNVERIFIABLE: LoomdTerminalCensus = {
  liveSessions: null,
  startedSinceActivation: null,
  daemonProtocolVersion: null
}

export const LOOMD_TERMINAL_CENSUS_METHODS = [
  defineMethod({
    name: LOOMD_TERMINAL_CENSUS_METHOD,
    permission: 'host-admin',
    share: 'not-shared',
    params: LoomdTerminalCensusParamsSchema,
    handler: async (params, { runtime }) => {
      if (params.closeAdmissionForMs === undefined) {
        return withChatSessions(await countTerminals(params, runtime))
      }
      // Before counting: a terminal admitted after the count would die with the stop, uncounted.
      const drained = await runtime.terminalUpdateAdmission.closeAndCount(
        { durationMs: params.closeAdmissionForMs, fenceId: params.admissionFenceId },
        async () => withChatSessions(await countTerminals(params, runtime))
      )
      return drained.settled
        ? { ...drained.value, admissionClosedUntil: drained.closedUntil }
        : { ...UNVERIFIABLE, inProcessSessions: null, admissionClosedUntil: drained.closedUntil }
    }
  })
]

/** Chats are not terminals, but their providers run inside loomd and end with its stop. */
function withChatSessions(census: LoomdTerminalCensus): LoomdTerminalCensus {
  let chatSessions: number | null
  try {
    chatSessions = getStructuredAgentSessionHost()?.chatSessionCount() ?? 0
  } catch {
    chatSessions = null
  }
  return { ...census, chatSessions }
}

async function countTerminals(
  params: z.infer<typeof LoomdTerminalCensusParamsSchema>,
  runtime: Pick<LoomRuntimeService, 'releaseFinishedAutomationRunTerminals'>
): Promise<LoomdTerminalCensus> {
  // Import lazily: daemon modules install xterm's global window and must not contaminate every dispatcher process.
  const { collectLoomdTerminalCensus } =
    await import('../../../../loomd/diagnostics/loomd-terminal-census')
  if (!params.releaseFinishedAutomationTerminals) {
    return collectLoomdTerminalCensus(params.activatedAt)
  }
  const before = await collectLoomdTerminalCensus(params.activatedAt)
  const released = await runtime.releaseFinishedAutomationRunTerminals()
  return settledCensus(
    () => collectLoomdTerminalCensus(params.activatedAt),
    before.liveSessions === null ? null : before.liveSessions - released
  )
}

/** Closed sessions leave the daemon a moment after the close; wait briefly for the count to drop. */
async function settledCensus(
  collect: () => Promise<LoomdTerminalCensus>,
  expectedAtMost: number | null
): Promise<LoomdTerminalCensus> {
  let census = await collect()
  for (let attempt = 0; attempt < 15 && expectedAtMost !== null; attempt += 1) {
    if (census.liveSessions === null || census.liveSessions <= expectedAtMost) {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
    census = await collect()
  }
  return census
}
