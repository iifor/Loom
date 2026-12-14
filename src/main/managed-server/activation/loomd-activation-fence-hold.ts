/** Retry live fences later, clear abandoned bare fences, and require recovery for interrupted journaled state. */
import {
  loomdActivationFenceExists,
  withStaleLoomdActivationRecoveryLock,
  type LoomdActivationLockOptions
} from './loomd-activation-lock'
import { readLoomdActivationTransaction } from './loomd-activation-transaction-store'
import { loomdActivationFenceLockDir } from './loomd-activation-transaction'
import { isRelayInstallLockStale } from '../install/remote-install-lock'
import { findExitedOwnLockToken } from './loomd-exited-own-lock'
import { loomdRemoteBaseDir } from '../install/loomd-remote-windows-node'

export const LOOMD_ACTIVATION_FENCE_BUSY_CODE = 'loomd_activation_fence_busy'
const LOOMD_ACTIVATION_RECOVERY_REQUIRED_CODE = 'loomd_activation_recovery_required'

type LoomdActivationFenceRefusal = {
  code: string
  reason: string
  /** Bare stale fence cleared; the caller may retry immediately. */
  cleared?: true
}

export async function loomdActivationFenceRefusal(
  options: LoomdActivationLockOptions,
  attempt: string
): Promise<LoomdActivationFenceRefusal> {
  const lockDir = loomdActivationFenceLockDir(options.host, options.remoteHome)
  const journal = (await readLoomdActivationTransaction(options).catch(() => null)) !== null
  const baseDir = loomdRemoteBaseDir(options.host, options.remoteHome)
  const stale =
    (await findExitedOwnLockToken(options, lockDir, { baseDir, guardsStateMutation: true })) !==
      null || (await isRelayInstallLockStale(options.conn, lockDir, options.host))
  if (stale && !journal && (await clearAbandonedFence(options))) {
    return {
      code: LOOMD_ACTIVATION_FENCE_BUSY_CODE,
      reason: `An abandoned fence held this host and was cleared; the ${attempt} is retried.`,
      cleared: true
    }
  }
  const stuck = stale || (journal && !(await loomdActivationFenceExists(options).catch(() => true)))
  return stuck
    ? {
        code: LOOMD_ACTIVATION_RECOVERY_REQUIRED_CODE,
        reason: `An interrupted update or stop holds this host, so the ${attempt} did not start. Recover it first.`
      }
    : {
        code: LOOMD_ACTIVATION_FENCE_BUSY_CODE,
        reason: `Another run is changing this host’s Loom server, so the ${attempt} did not start. It is retried on a later connect.`
      }
}

/** Drop a stale fence only after rechecking under takeover that no journal appeared. */
async function clearAbandonedFence(options: LoomdActivationLockOptions): Promise<boolean> {
  try {
    return await withStaleLoomdActivationRecoveryLock(options, async (lock) => {
      if (await readLoomdActivationTransaction(options)) {
        lock.retain()
        return false
      }
      return true
    })
  } catch {
    // Failed takeover leaves the fence intact for normal refusal classification.
    return false
  }
}
