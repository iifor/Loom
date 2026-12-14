/** Release conversion setups stranded before staging by refused SSH forwarding. Stop any activated slot, unregister, then use undeployed-fence release; source rows remain intact for retry. */
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { removeManagedLoomdEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-loomd-store'
import { findLoomdMigrationSourceCutoverForTarget } from '../../../persistence/migrating-loomd-catalog/cutover-journals/loomd-migration-cutover-journal'
import { releaseUndeployedMigrationFence } from '../../../ssh/migration-source/loomd-migration-source-fence'
import { closeLoomdManagedTunnel } from '../../lifecycle/loomd-managed-tunnel'
import type { SshTargetLoomdClaims } from '../../../ssh/targets/ssh-target-loomd-claims'
import { withLoomdActivationLock } from '../../activation/loomd-activation-lock'
import { withDeactivatedVersionCommitted } from '../../activation/loomd-activation-record'
import {
  readLoomdActivationRecord,
  writeLoomdActivationRecord
} from '../../activation/loomd-activation-record-store'
import { managedLoomdSlot } from '../../lifecycle/loomd-managed-runtime-context'
import { resolveLoomdRemoteContext } from '../../install/loomd-remote-context'
import { loomdStopFreedTheHost } from '../../install/loomd-remote-process-control'
import { loomdSlotDir, stopLoomdSlot } from '../../activation/loomd-recovery-slot'

import {
  getSshConnectionManager,
  getSshTargetRegistryStore
} from '../../../ssh/targets/ssh-target-registry'
import { errorMessage } from '../../../../shared/errors/error-message'

export async function releaseUnreachableLoomdSetup(args: {
  userDataPath: string
  claims: SshTargetLoomdClaims
  targetId: string
  signal?: AbortSignal
}): Promise<void> {
  const cutover = findLoomdMigrationSourceCutoverForTarget(args.userDataPath, args.targetId)
  // Staged/committed destinations require their own evidence before release.
  if (cutover?.phase !== 'source-fenced') {
    return
  }
  const environmentId = cutover.destinationEnvironmentId
  await closeLoomdManagedTunnel(environmentId).catch(() => undefined)
  await stopStrandedLoomd(args.targetId, args.signal).catch((error: unknown) => {
    console.warn(`[loomd] Could not stop the unreachable setup's server: ${errorMessage(error)}`)
  })
  const isRegistered = async (id: string): Promise<boolean> =>
    (await listEnvironments(args.userDataPath)).some((entry) => entry.id === id)
  // Unregister first so an interrupted release leaves a recoverable undeployed fence.
  if (await isRegistered(environmentId)) {
    await removeManagedLoomdEnvironment(args.userDataPath, environmentId)
  }
  await releaseUndeployedMigrationFence({
    userDataPath: args.userDataPath,
    claims: args.claims,
    targetId: args.targetId,
    isDestinationRegistered: isRegistered,
    signal: args.signal
  })
}

/** Clear active only after proven slot exit; daemon terminals may outlive it. */
async function stopStrandedLoomd(targetId: string, signal?: AbortSignal): Promise<void> {
  const target = getSshTargetRegistryStore()?.getTarget(targetId)
  const connectionManager = getSshConnectionManager()
  if (!target || !connectionManager) {
    return
  }
  const context = await resolveLoomdRemoteContext(
    target,
    await connectionManager.connect(target),
    signal
  )
  if (!context.activationRecord.active) {
    return
  }
  // Port is irrelevant because this recovery never launches a slot.
  const slot = managedLoomdSlot(context, 0, signal)
  await withLoomdActivationLock(
    slot,
    async () => {
      const record = await readLoomdActivationRecord(slot)
      if (!record.active) {
        return
      }
      const stopped = await stopLoomdSlot(slot, loomdSlotDir(slot, record.active), false)
      if (loomdStopFreedTheHost(stopped)) {
        await writeLoomdActivationRecord(slot, withDeactivatedVersionCommitted(record))
      }
    },
    () => undefined
  )
}
