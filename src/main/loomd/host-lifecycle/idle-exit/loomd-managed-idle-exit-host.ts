import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import type { RuntimeRpcClientActivity } from '../../../runtime/rpc/server/runtime-rpc'
import type { LoomdIdleExitEvidence } from './loomd-idle-exit-monitor'
import {
  activationFenceExists,
  createLoomdIdleProbes,
  installLoomdManagedIdleExit,
  resolveLoomdManagedIdleExit,
  type LoomdManagedIdleExitConfig,
  type LoomdManagedIdleExitPorts
} from './loomd-managed-idle-exit'
import type { LoomdDaemonRetirement } from '../../daemon/loomd-daemon-retirement'
import { recoverDaemonAfterCancelledIdleStop } from '../../daemon/loomd-idle-stop-daemon-recovery'
import {
  consumeLoomdIdleStopRecord,
  discardLoomdIdleStopRecord,
  writeLoomdIdleStopRecord
} from './loomd-idle-stop-record'
import type { LoomdShutdownTrigger } from '../loomd-lifecycle'
import {
  idleStopMayReleaseWslHolder,
  requestLoomdWslHolderRelease,
  withdrawLoomdWslHolderRelease
} from '../../instance-lock/loomd-wsl-holder-release'
import type { LoomdIdleStopRecord } from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-idle-exit'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'

let requestIdleShutdown: LoomdShutdownTrigger | null = null

/** Signal handling binds later; the quiet period must outlast the startup gap. */
export function bindLoomdIdleShutdown(request: LoomdShutdownTrigger): void {
  requestIdleShutdown = request
}

type LoomdIdleExitRuntimePorts = {
  rpc: { readClientActivity(): RuntimeRpcClientActivity; fenceForIdleStop(): void }
  agentStates: () => readonly { state: string }[]
  hasStagedMigration: () => boolean
  automationsBusy: () => boolean
  emulatorsBusy: () => Promise<boolean>
  /** Stop the monitor before recording signal-driven shutdown. */
  registerCleanup: (cleanup: () => void) => void
}

/** Under the startup lock, consume previous idle-stop evidence before this run can overwrite it. */
export function beginLoomdIdleExit(userDataPath: string): {
  previousIdleStop: LoomdIdleStopRecord | null | undefined
  start: (ports: LoomdIdleExitRuntimePorts) => Promise<void>
} {
  withdrawLoomdWslHolderRelease(userDataPath)
  const config = resolveLoomdManagedIdleExit(process.env)
  if (!config) {
    return { previousIdleStop: undefined, start: async () => {} }
  }
  const previousIdleStop = consumeLoomdIdleStopRecord(userDataPath)
  if (previousIdleStop) {
    console.error(`[loomd] the previous run stopped idle at ${previousIdleStop.stoppedAt}`)
  }
  const version = getAppEnvironment().getVersion()
  return {
    previousIdleStop,
    start: (ports) => startLoomdManagedIdleExit({ ...ports, config, userDataPath, version })
  }
}

async function startLoomdManagedIdleExit(
  input: LoomdIdleExitRuntimePorts & {
    config: LoomdManagedIdleExitConfig
    userDataPath: string
    version: string
  }
): Promise<void> {
  const { getLocalPtyProvider } = await import('../../../ipc/pty/provider/registry')
  const { getCurrentDaemonPid, getDaemonEndpointFacts, isDaemonTerminalAdmissionClosed } =
    await import('../../../daemon/providers/lifecycle/daemon-provider-state')
  const { countLiveLoomdDaemonSessions, retireLoomdDaemonIfIdle } =
    await import('../../daemon/loomd-daemon-retirement')
  const idleRecord = createIdleStopRecordOwnership(input.userDataPath)
  const hasChatProviders = (): boolean =>
    (getStructuredAgentSessionHost()?.chatSessionCount() ?? 0) > 0
  const ports: LoomdManagedIdleExitPorts = {
    readClientActivity: () => input.rpc.readClientActivity(),
    listTerminals: () => getLocalPtyProvider().listProcesses(),
    countDaemonSessions: countLiveLoomdDaemonSessions,
    hasDaemon: () => getDaemonEndpointFacts() !== null,
    agentStates: input.agentStates,
    hasChatProviders,
    hasStagedMigration: input.hasStagedMigration,
    automationsBusy: input.automationsBusy,
    emulatorsBusy: input.emulatorsBusy,
    activationFenceExists
  }
  // Client/terminal evidence is already checked; recheck other work exit would destroy.
  const nonTerminalWorkProbes = createLoomdIdleProbes(input.config, ports).filter(
    (probe) => probe.name !== 'clients' && probe.name !== 'terminals'
  )
  const hasNonTerminalWork = async (): Promise<boolean> => {
    for (const probe of nonTerminalWorkProbes) {
      if (
        (await Promise.resolve()
          .then(probe.read)
          .catch(() => 'unverifiable')) !== 'idle'
      ) {
        return true
      }
    }
    return false
  }
  const dispose = installLoomdManagedIdleExit({
    config: input.config,
    ports,
    stop: async (evidence) => {
      // Replacement must target only the daemon incarnation that agreed to retire.
      const retiringPid = getCurrentDaemonPid()
      const outcome = await stopForIdle(input, evidence, retireLoomdDaemonIfIdle)
      // Clients/providers can return while the retirement reply is pending.
      const activity = input.rpc.readClientActivity()
      if (
        hasChatProviders() ||
        activity.openConnections > 0 ||
        activity.requestsInFlight > 0 ||
        activity.lastRequestAt > evidence.quietSince
      ) {
        discardLoomdIdleStopRecord(input.userDataPath)
        const daemon = await recoverDaemonAfterCancelledIdleStop(outcome, {
          admissionClosed: isDaemonTerminalAdmissionClosed,
          retireAgain: () => retireLoomdDaemonIfIdle(),
          replaceDaemon: async () => {
            if (retiringPid === null) {
              throw new Error('the retiring daemon never identified itself')
            }
            const { restartDaemon } =
              await import('../../../daemon/providers/lifecycle/daemon-provider-restart')
            await restartDaemon({ expectedDaemonPid: retiringPid, endpointMayBeGone: true })
          }
        })
        if (daemon === 'serving' || (await hasNonTerminalWork())) {
          return false
        }
        commitIdleStop(input.rpc, idleRecord)
        return true
      }
      if (idleStopMayReleaseWslHolder(process.env, outcome)) {
        try {
          requestLoomdWslHolderRelease(input.userDataPath)
        } catch (error) {
          console.error('[loomd] could not release the WSL distro holder:', error)
        }
      }
      // Same turn as the check above: no request can slip in between and be lost to the exit.
      commitIdleStop(input.rpc, idleRecord)
      return true
    }
  })
  input.registerCleanup(() => {
    dispose()
    idleRecord.onShutdown()
  })
}

/** Stop, then fence admission in the same turn (cleanup starts a microtask later), only when
 *  this idle stop owns the stop: a SIGTERM stop already under way is no idle stop. */
function commitIdleStop(
  rpc: LoomdIdleExitRuntimePorts['rpc'],
  idleRecord: ReturnType<typeof createIdleStopRecordOwnership>
): void {
  if (idleRecord.requestShutdown(requestIdleShutdown)) {
    rpc.fenceForIdleStop()
  }
}

/** Discard failed, overdue and externally superseded idle stops, including cleanup before request completion. */
export function createIdleStopRecordOwnership(userDataPath: string): {
  requestShutdown(request: LoomdShutdownTrigger | null): boolean
  onShutdown(): void
} {
  let idleOwnsStop = false
  // The holder release rides on the idle stop: a stop that is not idle must not end the distro.
  const discard = (): void => {
    discardLoomdIdleStopRecord(userDataPath)
    withdrawLoomdWslHolderRelease(userDataPath)
  }
  return {
    requestShutdown: (request) => {
      // Cleanup may run before the trigger returns, so establish ownership first.
      idleOwnsStop = true
      if (request?.('idle', discard) !== true) {
        idleOwnsStop = false
        discard()
      }
      return idleOwnsStop
    },
    onShutdown: () => {
      if (!idleOwnsStop) {
        discard()
      }
    }
  }
}

async function stopForIdle(
  input: { userDataPath: string; version: string },
  evidence: LoomdIdleExitEvidence,
  retireDaemon: () => Promise<LoomdDaemonRetirement>
): Promise<LoomdDaemonRetirement> {
  console.error(`[loomd] stopping: no client, terminal or job for ${evidence.timeoutMs}ms`)
  try {
    writeLoomdIdleStopRecord(input.userDataPath, evidence, input.version)
  } catch (error) {
    console.error('[loomd] could not record the idle stop:', error)
  }
  // Only the daemon’s atomic empty census can authorize retirement.
  const outcome = await retireDaemon().catch((error: unknown): LoomdDaemonRetirement => ({
    retirement: 'unverifiable',
    liveSessions: null,
    reason: String(error)
  }))
  console.error(
    `[loomd] terminal daemon on idle stop: ${outcome.retirement}${outcome.reason ? ` (${outcome.reason})` : ''}`
  )
  return outcome
}
