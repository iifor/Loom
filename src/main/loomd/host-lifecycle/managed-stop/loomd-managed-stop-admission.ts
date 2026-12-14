import type { LoomdManagedStopRequest } from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'
import { persistLoomdDaemonRetirementRecord } from './loomd-completed-stop-receipt'
import type { LoomdDaemonRetirement } from '../../daemon/loomd-daemon-retirement'
import { stopLoomdAutomationScheduler } from '../../host-runtime/loomd-automations'
import { holdLoomdTerminalAdmissionUntilExit } from './loomd-stop-terminal-admission'
import { markHostShuttingDown } from '../../../startup/quit/host-shutdown-state'

// Keep daemon imports lazy so entry loading cannot initialize native code.
async function retireLazily(signal?: AbortSignal): Promise<LoomdDaemonRetirement> {
  const { retireLoomdDaemonIfIdle } = await import('../../daemon/loomd-daemon-retirement')
  return retireLoomdDaemonIfIdle(signal ? { signal } : {})
}

/** Record managed-stop outcomes without vetoing the stop. */
export async function prepareLoomdManagedStop(
  request: LoomdManagedStopRequest,
  retire: (signal?: AbortSignal) => Promise<LoomdDaemonRetirement> = retireLazily,
  stopAutomations: () => void = stopLoomdAutomationScheduler,
  holdTerminalAdmission: () => void = holdLoomdTerminalAdmissionUntilExit,
  signal?: AbortSignal
): Promise<void> {
  // Shutting down from here, before the drain, so nothing gated on it starts during retirement.
  markHostShuttingDown()
  // Fence spawns before potentially slow daemon retirement.
  holdTerminalAdmission()
  // Stop dispatch before census so new runs cannot race shutdown.
  stopAutomations()
  if (!request.retireIdleDaemon || signal?.aborted) {
    return
  }
  const outcome = await retire(signal).catch((error: unknown): LoomdDaemonRetirement => ({
    retirement: 'unverifiable',
    liveSessions: null,
    reason: `Retirement failed: ${error instanceof Error ? error.message : String(error)}`
  }))
  // Late completion after the bounded prepare budget elapsed must not write stale receipts.
  if (signal?.aborted) {
    return
  }
  try {
    persistLoomdDaemonRetirementRecord(request, outcome)
  } catch (error) {
    // Missing retirement records remain unverifiable to the completion reader.
    console.error('[loomd] could not record daemon retirement:', error)
  }
}
