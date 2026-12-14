/** Pair with an already-running foreign build before considering update; an unpaired first deploy cannot census its terminals. */
import type { ServeReadiness } from '../../server/serve-readiness'
import type { LoomdManagedDeferral } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import { loomdActivationFenceRefusal } from './loomd-activation-fence-hold'
import { LoomdActiveReadinessError, probeActiveLoomdReadiness } from './loomd-active-readiness'
import type { LoomdActivationRecord } from './loomd-activation-record'
import { readLoomdActivationRecord } from './loomd-activation-record-store'
import { wakeStoppedManagedLoomd } from '../lifecycle/loomd-managed-wake'
import { resolveLoomdSlotIdentity, type LoomdSlotOptions } from './loomd-recovery-slot'

export type LoomdRunningAdoption = {
  version: string
  readiness: ServeReadiness
  /** Reads the adopted slot's readiness again, e.g. after it rebinds its port. */
  reprobe: () => Promise<ServeReadiness>
}

/** No foreign activation returns null for normal deploy. A held peer fence defers: deploying without pairing would only fail census (#28833). */
export async function adoptRunningLoomdVersion(
  slot: LoomdSlotOptions,
  record: LoomdActivationRecord,
  localVersion: string,
  retryClearedFence = true
): Promise<LoomdRunningAdoption | LoomdManagedDeferral | null> {
  if (!record.active || record.active === localVersion) {
    return null
  }
  // Wake only on proven server exit; idle stops leave daemon terminals alive.
  const wake = await wakeStoppedManagedLoomd(slot)
  switch (wake.outcome) {
    // Another desktop stopped it meanwhile; the deploy's own gates decide.
    case 'not-activated':
      return null
    case 'fenced': {
      // E.g. another desktop starting it after a reboot; a later connect pairs with it.
      const { cleared, ...refusal } = await loomdActivationFenceRefusal(slot, 'server start')
      if (cleared && retryClearedFence) {
        return adoptRunningLoomdVersion(slot, record, localVersion, false)
      }
      return { outcome: 'deferred', candidateVersion: localVersion, ...refusal, forceable: false }
    }
    case 'unverifiable':
      throw new LoomdActiveReadinessError(
        'unverifiable',
        `Loom ${record.active} runs this host's server, but its process state is unverifiable, ` +
          'so it was left as it is. Try connecting again.'
      )
    case 'recovery-refused':
      throw new Error(wake.reason)
    case 'serving':
    case 'started':
      break
  }
  // Re-read activation because wake follows peer changes to the current record.
  const active = (await readLoomdActivationRecord(slot)).active
  if (!active || active === localVersion) {
    return null
  }
  const identity = await resolveLoomdSlotIdentity(slot, active)
  const reprobe = () =>
    probeActiveLoomdReadiness(
      { ...slot, remoteInstallDir: identity.remoteDir },
      { buildHash: identity.buildHash, fullVersion: identity.version }
    )
  return { version: active, readiness: await reprobe(), reprobe }
}
