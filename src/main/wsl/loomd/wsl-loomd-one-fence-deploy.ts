/**
 * A same-version WSL connect takes one activation fence instead of two: the deploy confirms the
 * slot is installed and skips its own fence, then the wake's fence re-reads the record and starts
 * the slot if it stopped. A fence the snapshot saw held, another version active by then, or a busy
 * fence all run the full deploy and wake, as before.
 */
import type { LoomdActivationRecord } from '../../managed-server/activation/loomd-activation-record'
import { wakeExpectedLoomdUnderOneFence } from '../../managed-server/lifecycle/loomd-managed-wake'
import type {
  LoomdDeployOptions,
  LoomdDeployResult
} from '../../managed-server/install/loomd-remote-deploy'
import type { LoomdSlotOptions } from '../../managed-server/activation/loomd-recovery-slot'

type DeployExtra = Pick<LoomdDeployOptions, 'preRead' | 'sameVersionFencedByCaller'>

export async function deployWslLoomdWithOneFence(
  slot: LoomdSlotOptions,
  deploy: (extra: DeployExtra) => Promise<LoomdDeployResult>,
  hinted: { preRead?: { record: LoomdActivationRecord; fenceOpen: boolean } }
): Promise<{ deployed: LoomdDeployResult; woken: boolean }> {
  if (!hinted.preRead?.fenceOpen) {
    return { deployed: await deploy(hinted), woken: false }
  }
  const first = await deploy({ ...hinted, sameVersionFencedByCaller: true })
  if (first.outcome !== 'already-active') {
    return { deployed: first, woken: false }
  }
  const wake = await wakeExpectedLoomdUnderOneFence(slot, first.fullVersion)
  if (wake.outcome === 'replan' || wake.outcome === 'fenced') {
    // The host moved since the snapshot, so this deploy takes no hints.
    return { deployed: await deploy({}), woken: false }
  }
  if (wake.outcome === 'recovery-refused') {
    throw new Error(wake.reason)
  }
  return { deployed: first, woken: true }
}
