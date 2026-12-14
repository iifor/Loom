// Live terminals block idle exit; ordinary shutdown disconnects without killing their daemon.
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { RELAY_INSTALL_LOCK_NAME } from '../../../../shared/remote-runtime/relay/relay-install-lock-name'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'
import type { RuntimeRpcClientActivity } from '../../../runtime/rpc/server/runtime-rpc'
import { LOOMD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../../shared/remote-runtime/serve-supervisor/loomd-managed-launch-env'
import {
  LOOMD_IDLE_EXIT_TIMEOUT_MS,
  readLoomdE2EIdleTimeoutMs,
  readLoomdIdleTimeoutMs
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-idle-exit'
import {
  LoomdIdleExitMonitor,
  type LoomdIdleExitEvidence,
  type LoomdIdleProbe,
  type LoomdIdleVerdict
} from './loomd-idle-exit-monitor'

export type LoomdManagedIdleExitConfig = { timeoutMs: number; activationRoot: string }

/** User-started/paired servers never idle out; only client-managed launches opt in. */
export function resolveLoomdManagedIdleExit(
  env: NodeJS.ProcessEnv
): LoomdManagedIdleExitConfig | null {
  const activationRoot = env[LOOMD_MANAGED_ACTIVATION_ROOT_ENV]
  if (!activationRoot) {
    return null
  }
  return {
    timeoutMs:
      readLoomdE2EIdleTimeoutMs(env) ?? readLoomdIdleTimeoutMs(env) ?? LOOMD_IDLE_EXIT_TIMEOUT_MS,
    activationRoot
  }
}

export type LoomdManagedIdleExitPorts = {
  readClientActivity: () => RuntimeRpcClientActivity
  listTerminals: () => Promise<readonly unknown[]>
  /** Null means some daemon generation did not answer. */
  countDaemonSessions: () => Promise<number | null>
  hasDaemon: () => boolean
  agentStates: () => readonly { state: string }[]
  hasChatProviders: () => boolean
  hasStagedMigration: () => boolean
  /** Enabled schedules or unsettled runs would be lost on exit. */
  automationsBusy: () => boolean
  /** Exit would shut down the emulators Loom started for a workspace. */
  emulatorsBusy: () => Promise<boolean>
  activationFenceExists: (root: string) => Promise<boolean>
}

export function createLoomdIdleProbes(
  config: LoomdManagedIdleExitConfig,
  ports: LoomdManagedIdleExitPorts
): LoomdIdleProbe[] {
  const verdict = (busy: boolean): LoomdIdleVerdict => (busy ? 'busy' : 'idle')
  return [
    {
      name: 'clients',
      read: () => {
        const activity = ports.readClientActivity()
        return verdict(activity.openConnections > 0 || activity.requestsInFlight > 0)
      }
    },
    {
      name: 'terminals',
      read: async () => {
        if ((await ports.listTerminals()).length > 0) {
          return 'busy'
        }
        // Daemons may retain sessions absent from this process’s provider inventory.
        if (!ports.hasDaemon()) {
          return 'idle'
        }
        const live = await ports.countDaemonSessions()
        return live === null ? 'unverifiable' : verdict(live > 0)
      }
    },
    {
      name: 'agents',
      read: () => verdict(ports.agentStates().some((entry) => entry.state === 'working'))
    },
    { name: 'chat-providers', read: () => verdict(ports.hasChatProviders()) },
    { name: 'migration', read: () => verdict(ports.hasStagedMigration()) },
    { name: 'automations', read: () => verdict(ports.automationsBusy()) },
    { name: 'emulators', read: async () => verdict(await ports.emulatorsBusy()) },
    {
      name: 'activation',
      read: async () => verdict(await ports.activationFenceExists(config.activationRoot))
    }
  ]
}

/** A bare activation root may be interrupted acquisition; only its lock proves a held fence. */
export async function activationFenceExists(root: string): Promise<boolean> {
  try {
    await stat(join(root, RELAY_INSTALL_LOCK_NAME))
    return true
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return false
    }
    throw error
  }
}

export function installLoomdManagedIdleExit(input: {
  config: LoomdManagedIdleExitConfig
  ports: LoomdManagedIdleExitPorts
  stop: (evidence: LoomdIdleExitEvidence) => void | boolean | Promise<void | boolean>
}): () => void {
  const monitor = new LoomdIdleExitMonitor({
    timeoutMs: input.config.timeoutMs,
    probes: createLoomdIdleProbes(input.config, input.ports),
    lastClientActivityAt: () => input.ports.readClientActivity().lastRequestAt,
    onIdle: input.stop
  })
  monitor.start()
  return () => monitor.stop()
}
