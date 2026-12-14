import { redactRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { LoomdManagedRecoveryResult } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import { recoverInterruptedLoomdActivation } from '../activation/loomd-activation-recovery'
import { managedLoomdSlot, resolveLinkedLoomdContext } from './loomd-managed-runtime-context'

import { refreshMaintainedLoomdPairing } from './loomd-maintenance-pairing-refresh'
import type { LifecycleArgs } from './loomd-managed-lifecycle'
import { withManagedLoomdLifecycle, followLaunchedServerPort } from './loomd-managed-lifecycle'

export async function recoverManagedLoomdEnvironment(
  userDataPath: string,
  args: LifecycleArgs & { acceptChangedState?: boolean }
): Promise<LoomdManagedRecoveryResult> {
  return await withManagedLoomdLifecycle(
    userDataPath,
    args.selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedLoomdContext(environment, deployment, args.signal)
      const result = await recoverInterruptedLoomdActivation({
        ...managedLoomdSlot(context, deployment.remotePort, args.signal),
        acceptChangedState: args.acceptChangedState === true
      })
      if (result.outcome !== 'recovered') {
        return result
      }
      const updated = result.readiness
        ? await refreshMaintainedLoomdPairing(userDataPath, environment.id, result.readiness)
        : environment
      if (result.activeVersion) {
        await followLaunchedServerPort(userDataPath, environment.id)
      }
      return {
        outcome: 'recovered',
        resolution: result.resolution,
        activeVersion: result.activeVersion,
        environment: redactRuntimeEnvironment(updated)
      }
    }
  )
}
