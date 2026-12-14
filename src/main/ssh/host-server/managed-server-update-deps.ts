import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { ManagedServerUpdateDeps } from './managed-server-update-check'
import { autoUpdateManagedLoomdEnvironment } from '../../managed-server/lifecycle/loomd-managed-auto-update'
import { requireManagedLoomdTargetStore } from '../../managed-server/lifecycle/loomd-managed-runtime-context'
import {
  loomdUpdateFailedThisLaunch,
  recordLoomdUpdateFailedThisLaunch
} from '../../managed-server/lifecycle/loomd-managed-update-failure-memory'

export function managedServerUpdateDeps(userDataPath: string): ManagedServerUpdateDeps {
  const registry = requireManagedLoomdTargetStore()
  const appVersion = getAppEnvironment().getVersion()
  return {
    autoUpdate: async (environmentId, options) =>
      await autoUpdateManagedLoomdEnvironment(userDataPath, {
        environmentId,
        appVersion,
        ...options
      }),
    // Re-read the store: caller snapshots may predate an overlapping check's failure.
    recordedUpdateFailure: (target) => {
      const failure = (registry.getTarget(target.id) ?? target).managedServerUpdateFailure
      return failure?.appVersion === appVersion ? failure.reason : null
    },
    // Only attempted failures suppress retry; keep launch-only state out of peer-published SshTarget.
    failedThisLaunch: (target) => loomdUpdateFailedThisLaunch({ kind: 'ssh', id: target.id }),
    recordUpdateFailure: (target, reason) => {
      recordLoomdUpdateFailedThisLaunch(
        { kind: 'ssh', id: target.id },
        { code: 'loomd_update_failed', reason }
      )
      registry.updateTarget(target.id, { managedServerUpdateFailure: { reason, appVersion } })
    },
    clearUpdateFailure: (target) => {
      registry.updateTarget(target.id, { managedServerUpdateFailure: undefined })
    }
  }
}
