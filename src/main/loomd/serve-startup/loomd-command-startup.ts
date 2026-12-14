import { startLoomd } from '../host-runtime/loomd-entry'
import process from 'node:process'
import { resolveLoomdInstallRoot } from '../host-runtime/loomd-app-paths'
import { LOOMD_USAGE, parseArgs } from './loomd-command-arguments'
import {
  installLoomdShutdownSignals,
  type LoomdShutdownTrigger
} from '../host-lifecycle/loomd-lifecycle'
import { installLoomdProcessErrorGuards } from '../host-lifecycle/loomd-process-error-guards'
import { installLoomdStopRequestListeners } from '../host-lifecycle/managed-stop/loomd-stop-request-listener'
import { prepareLoomdManagedStop } from '../host-lifecycle/managed-stop/loomd-managed-stop-admission'
import { LOOMD_MANAGED_STOP_PREPARE_DEADLINE_MS } from '../host-lifecycle/managed-stop/loomd-stop-deadlines'
import { stopLoomdAfterStartup } from '../host-lifecycle/loomd-stop-after-startup'
import { takeLoomdSupervisorChannel } from '../host-lifecycle/loomd-supervisor-channel'
import { bindLoomdIdleShutdown } from '../host-lifecycle/idle-exit/loomd-managed-idle-exit-host'

export type LoomdLaunch = {
  /** A supervisor that performs cutovers holds this server's IPC channel. */
  supervisorOwned: boolean
  installRoot: string
  getShutdownTrigger: () => LoomdShutdownTrigger | null
}

let beforeStart: ((launch: LoomdLaunch) => Promise<unknown>) | null = null

/**
 * Runs once before the runtime starts, so RPC never serves without it. Nothing registers one in
 * production: the server entry must not reach the updater's code until it is enabled.
 */
export function setLoomdBeforeStartHook(hook: typeof beforeStart): void {
  beforeStart = hook
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const options = parseArgs(argv)
  if (options.help) {
    console.log(LOOMD_USAGE)
    return
  }
  // A supervised child must be stoppable by its supervisor before it can take the profile.
  const supervisor = takeLoomdSupervisorChannel()
  if (supervisor.owned && !process.connected) {
    console.error('loomd: the supervisor is already gone; not starting')
    process.exit(1)
  }
  await supervisor.armed().catch((error: unknown) => {
    console.error(`loomd: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
  const installRoot = resolveLoomdInstallRoot()
  let shutdownTrigger: LoomdShutdownTrigger | null = null
  await beforeStart?.({
    supervisorOwned: supervisor.owned,
    installRoot,
    getShutdownTrigger: () => shutdownTrigger
  }).catch((error: unknown) => {
    console.warn('[loomd] A launch hook failed; starting without it', error)
  })
  // Fire-and-forget startup work can reject before its first await completes.
  installLoomdProcessErrorGuards(() => shutdownTrigger)
  const startup = startLoomd(options)
  const requestShutdown = installLoomdShutdownSignals(() => stopLoomdAfterStartup(startup))
  shutdownTrigger = requestShutdown
  const handle = await startup
  // Stop requests must name the runtime/instance established by startup.
  installLoomdStopRequestListeners(
    (managedStop) =>
      requestShutdown(
        'stop request',
        undefined,
        0,
        managedStop
          ? {
              run: (signal) =>
                prepareLoomdManagedStop(managedStop, undefined, undefined, undefined, signal),
              deadlineMs: LOOMD_MANAGED_STOP_PREPARE_DEADLINE_MS
            }
          : undefined
      ),
    {
      installRoot,
      managedStop: handle.managedStop
    }
  )
  bindLoomdIdleShutdown(requestShutdown)
}
