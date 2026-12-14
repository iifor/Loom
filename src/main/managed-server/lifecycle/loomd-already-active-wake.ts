import { LoomdCrashLoopError, wakeManagedLoomdUnlessCrashLooping } from './loomd-managed-crash-loop'
import { wakeStoppedManagedLoomd } from './loomd-managed-wake'
import type { LoomdSlotOptions } from '../activation/loomd-recovery-slot'

/** Already-active deploys launch nothing; wake that slot only on proven exit, including after reboot. Return whether it was started. */
export async function wakeAlreadyActiveLoomd(
  options: LoomdSlotOptions,
  /** SSH-managed hosts share the crash-loop brake with every other automatic wake. */
  managed?: { environmentId: string; hostLabel: string }
): Promise<boolean> {
  const wake = managed
    ? await wakeManagedLoomdUnlessCrashLooping(managed.environmentId, managed.hostLabel, options)
    : await wakeStoppedManagedLoomd(options)
  if (wake.outcome === 'crash-loop') {
    throw new LoomdCrashLoopError(wake.detail)
  }
  if (wake.outcome === 'recovery-refused') {
    throw new Error(wake.reason)
  }
  return wake.outcome === 'started'
}
