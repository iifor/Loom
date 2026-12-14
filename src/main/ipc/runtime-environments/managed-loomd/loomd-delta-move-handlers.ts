import { ipcMain } from 'electron'
/** IPC for a host an older build changed after conversion: move its newer projects, or keep the server's. */
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type {
  LoomdDeltaMovePreview,
  LoomdDeltaMoveResult
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { requireManagedLoomdInfrastructure } from '../../../managed-server/lifecycle/loomd-managed-runtime-context'
import { ensureLoomdManagedTunnel } from '../../../managed-server/lifecycle/loomd-managed-tunnel'
import {
  keepLoomdServerVersion,
  runLoomdDeltaMove
} from '../../../managed-server/migration/cutover/loomd-migration-delta-move'
import { planLoomdDeltaMove } from '../../../managed-server/migration/cutover/loomd-migration-delta-plan'
import { censusHostRelayTerminalsFor } from '../../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import {
  loomdMigrationDestinationFor,
  loomdServerAutomationEnablerFor
} from '../../../managed-server/lifecycle/loomd-runtime-conversion-wiring'
import { enableMovedLoomdAutomationsForTarget } from '../../../persistence/migrating-loomd-catalog/retained-source/loomd-migration-moved-automations'
import { requiredString } from './loomd-runtime-lifecycle-handlers'
import { publishResolvedChangedHostStatus } from './runtime-environment-managed-tunnel'
import { runTargetLifecycle } from '../../ssh/ssh-target-lifecycle-queue'

export function registerLoomdDeltaMoveHandlers(
  getUserDataPath: () => string,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:previewLoomdDeltaMove',
    (_event, args: { sshTargetId: string }): LoomdDeltaMovePreview => {
      const { store, target } = requireChangedHost(args)
      const plan = planLoomdDeltaMove(getUserDataPath(), store, target)
      const { sshTargetId, environmentId, added, notReflected, blockers } = plan
      return { sshTargetId, environmentId, added, notReflected, blockers }
    }
  )
  ipc.handle(
    'runtimeEnvironments:moveLoomdDelta',
    async (_event, args: { sshTargetId: string }): Promise<LoomdDeltaMoveResult> => {
      const userDataPath = getUserDataPath()
      const { store, claims, target } = requireChangedHost(args)
      const environment = (await listEnvironments(userDataPath)).find(
        (entry) => entry.id === target.loomdFence?.environmentId
      )
      if (!environment) {
        throw new Error('This host’s Loom server is no longer registered.')
      }
      const result = await runLoomdDeltaMove({
        userDataPath,
        store,
        claims,
        target,
        environment,
        connectDestination: async () =>
          loomdMigrationDestinationFor(
            await ensureLoomdManagedTunnel(userDataPath, environment.id)
          ),
        censusHost: censusHostRelayTerminalsFor(target),
        runTargetLifecycle
      })
      if (result.outcome === 'moved') {
        // Tunnel repair may have re-paired the server; read its current credentials.
        const paired = (await listEnvironments(userDataPath)).find(
          (entry) => entry.id === environment.id
        )
        const automationsLeftDisabled = await enableMovedLoomdAutomationsForTarget(
          userDataPath,
          target.id,
          loomdServerAutomationEnablerFor(paired ?? environment)
        ).catch((error: unknown) => {
          console.warn('[ssh] Could not re-enable moved automations:', error)
          return 0
        })
        publishResolvedChangedHostStatus(target, environment.id, automationsLeftDisabled)
      }
      return result
    }
  )
  ipc.handle(
    'runtimeEnvironments:keepLoomdServerVersion',
    async (_event, args: { sshTargetId: string }): Promise<void> => {
      const { store, claims, target, environmentId } = requireChangedHost(args)
      await runTargetLifecycle(target.id, () =>
        keepLoomdServerVersion({ userDataPath: getUserDataPath(), store, claims, target })
      )
      publishResolvedChangedHostStatus(target, environmentId)
    }
  )
}

function requireChangedHost(args: { sshTargetId: string } | undefined) {
  const sshTargetId = requiredString(args?.sshTargetId, 'SSH target')
  const { targetStore, claims } = requireManagedLoomdInfrastructure()
  const store = targetStore.getLoomdMigrationSource()
  const target = store.getSshTarget(sshTargetId)
  if (!target?.loomdFence?.sourceChangedAt) {
    throw new Error('This SSH host has no changes from an older Loom to resolve.')
  }
  return { store, claims, target, environmentId: target.loomdFence.environmentId }
}
