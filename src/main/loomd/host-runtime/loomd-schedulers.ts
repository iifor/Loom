import type { AutomationService } from '../../automations/automation-service'
import type { Store } from '../../persistence/loading-store/store'
import type { LoomRuntimeService } from '../../runtime/loom-runtime'
import { startWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-startup'
import { getWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-registry'
import { loomdAutomationsKeepHostBusy, startLoomdAutomations } from './loomd-automations'
import type { LoomdUsageClients } from './loomd-usage-service'

/** The host's own background jobs: automation schedules and workspace cleanup rules. */
export function startLoomdSchedulers(
  runtime: LoomRuntimeService,
  store: Store,
  usage: LoomdUsageClients,
  registerCleanup: (cleanup: () => void) => void
): { automations: AutomationService } {
  const automations = startLoomdAutomations(runtime, store, usage, registerCleanup)
  const cleanupRunner = startWorkspaceCleanupRunner(runtime, store)
  registerCleanup(() => cleanupRunner?.stop())
  return { automations }
}

/** A cleanup run mid-removal must finish before idle exit, like a pending automation run. */
export function loomdSchedulersKeepHostBusy(runtime: LoomRuntimeService, store: Store): boolean {
  return (
    loomdAutomationsKeepHostBusy(store) || getWorkspaceCleanupRunner(runtime)?.isRunning() === true
  )
}
