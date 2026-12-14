import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { startLoomdWithHost } from '../loomd/host-lifecycle/loomd-lifecycle'
import type { LoomdHandle, LoomdOptions } from '../loomd/serve-startup/loomd-start-contract'
import type { AutomationService } from '../automations/automation-service'
import type { Store } from '../persistence/loading-store/store'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import type { StatsCollector } from '../stats/collector'
import { activateBackendServices } from './service-composition'
import { BackendCoreProfileShutdown } from './core-profile-shutdown'

export type BackendExposedCoreServices = {
  stats: StatsCollector
  automations: AutomationService
  getAdditionalCodexHomePaths: () => readonly string[]
}

export type BackendCoreHost = {
  userDataPath: string
  supervised: boolean
  options: LoomdOptions
  prepareCliLauncher(): Promise<void>
  prepareSecrets(userDataPath: string): Promise<void>
  runQuitHandlers(): void
  onProgress?(stage: string): void
  exposeRuntime?(
    runtime: LoomRuntimeService,
    store: Store,
    services: BackendExposedCoreServices
  ): void
}

export async function startBackendCore(host: BackendCoreHost): Promise<LoomdHandle> {
  const { userDataPath } = host
  let closeObservability = (): Promise<void> => Promise.resolve()
  const profileShutdown = new BackendCoreProfileShutdown()
  const { readiness, instance, stop } = await startLoomdWithHost(
    userDataPath,
    (registerCleanup) =>
      activateBackendServices({
        supervised: host.supervised,
        registerCleanup,
        activate: async (cleanup) => {
          const { activateBackendRuntime } = await import('./core-runtime-activation')
          return activateBackendRuntime(host, cleanup, profileShutdown, (close) => {
            closeObservability = close
          })
        }
      }),
    async () => {
      try {
        host.runQuitHandlers()
      } finally {
        // Close after quit handlers, including failed ones, so their spans reach disk.
        const closing = closeObservability()
        closeObservability = () => Promise.resolve()
        await closing
      }
    },
    profileShutdown.checkpoint
  )
  const version = getAppEnvironment().getVersion()
  return {
    readiness,
    managedStop: { version, runtimeId: readiness.runtimeId, instance },
    stop
  }
}
