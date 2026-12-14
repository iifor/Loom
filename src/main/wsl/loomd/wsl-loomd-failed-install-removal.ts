/** A slot this connect uploaded whose candidate then failed its start check is deleted, so the next connect re-uploads it instead of relaunching the same broken bytes. */
import { readLoomdActivationRecord } from '../../managed-server/activation/loomd-activation-record-store'
import { loomdGcPinnedDirNames } from '../../managed-server/activation/loomd-activation-record'
import {
  probeLoomdSlotReadiness,
  provenLiveDaemonVersion
} from '../../managed-server/lifecycle/loomd-managed-version-gc'
import { withLoomdActivationLock } from '../../managed-server/activation/loomd-activation-lock'
import { removeRemoteInstallVersionDir } from '../../managed-server/install/remote-install-gc'
import {
  LOOMD_INSTALL_MODEL,
  remoteInstallDirName
} from '../../managed-server/install/remote-install-model'
import { readLoomdGcTransactionPins } from '../../managed-server/activation/loomd-gc-transaction-pins'
import {
  loomdSlotDir,
  type LoomdSlotOptions
} from '../../managed-server/activation/loomd-recovery-slot'
import type { LoomdDeployResult } from '../../managed-server/install/loomd-remote-deploy'
import { isWslLoomdSlotInUse } from './wsl-loomd-slot-process-probe'

export async function removeFailedFreshWslLoomdInstall(
  slot: LoomdSlotOptions,
  deployed: LoomdDeployResult
): Promise<void> {
  if (
    deployed.outcome !== 'installed-not-activated' ||
    !deployed.startCheckFailed ||
    !deployed.freshlyInstalled
  ) {
    return
  }
  const version = deployed.fullVersion
  try {
    // Under the activation fence, so no activator can preflight or launch this slot meanwhile.
    const outcome = await withLoomdActivationLock(
      slot,
      async () => {
        if (!(await mayRemove(slot, version))) {
          return 'pinned'
        }
        const removed = await removeRemoteInstallVersionDir(
          slot.conn,
          LOOMD_INSTALL_MODEL,
          loomdSlotDir(slot, version),
          slot.host,
          { isDirLive: (dir) => isWslLoomdSlotInUse(slot, dir) }
        )
        return removed ? 'removed' : 'in-use'
      },
      () => 'fenced'
    )
    console.warn(
      outcome === 'removed'
        ? `[wsl-loomd] Removed loomd ${version}, which failed its start check after install.`
        : `[wsl-loomd] Kept failed loomd ${version} (${outcome}): it may still be in use.`
    )
  } catch (error) {
    // The connect already failed; a cleanup error must not replace its reason.
    console.warn(`[wsl-loomd] Could not remove failed loomd ${version}:`, error)
  }
}

/** The GC's pins: active, rollback target, the active daemon's build and any journaled slot. */
async function mayRemove(slot: LoomdSlotOptions, version: string): Promise<boolean> {
  const dirName = remoteInstallDirName(LOOMD_INSTALL_MODEL, version)
  const record = await readLoomdActivationRecord(slot)
  // Nothing active serves terminals; a daemon the rejected candidate left here is caught by the process probe.
  const liveDaemonVersion = record.active
    ? provenLiveDaemonVersion(await probeLoomdSlotReadiness(slot, record.active))
    : null
  if (liveDaemonVersion === undefined) {
    return false
  }
  if (loomdGcPinnedDirNames(record, liveDaemonVersion).includes(dirName)) {
    return false
  }
  const transaction = await readLoomdGcTransactionPins(slot, { callerHoldsFence: true })
  return transaction.state === 'pinned' && !transaction.dirNames.includes(dirName)
}
