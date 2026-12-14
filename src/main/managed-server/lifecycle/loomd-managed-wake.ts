// Loomd exit does not prove terminal exit: the terminal daemon can outlive the server.
import { LOOMD_FENCE_OWNER_FILENAME } from '../activation/loomd-activation-fence-scope'
import type { ServeReadiness } from '../../server/serve-readiness'
import { readLoomdActivationRecord } from '../activation/loomd-activation-record-store'
import { randomUUID } from 'node:crypto'
import {
  loomdActivationFenceExists,
  releaseLoomdActivationFence,
  withLoomdActivationLock
} from '../activation/loomd-activation-lock'
import { loomdLivenessProvenExited } from '../install/loomd-remote-launch'
import { readBoundedLoomdRemoteRecord } from '../install/loomd-remote-record-file'
import { loomdActivationFenceLockDir } from '../activation/loomd-activation-transaction'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'

import { readLoomdActivationTransaction } from '../activation/loomd-activation-transaction-store'
import {
  LOOMD_RECOVERY_UNVERIFIABLE_CODE,
  recoverInterruptedLoomdActivation
} from '../activation/loomd-activation-recovery'
import {
  ensureLoomdSlotServing,
  loomdSlotDir,
  resolveLoomdSlotIdentity,
  slotLiveness,
  type LoomdSlotOptions
} from '../activation/loomd-recovery-slot'

type LoomdManagedWake =
  | { outcome: 'serving' | 'not-activated' | 'unverifiable' }
  /** A recovery launch that failed is still a failed run. */
  | { outcome: 'fenced'; launchFailure?: Error }
  | { outcome: 'started'; readiness: ServeReadiness }
  | { outcome: 'recovery-refused'; reason: string; launchFailure?: Error }

/** Proven stopped, but the caller's gate refused a new launch; only gated wakes can see it. */
type LoomdManagedGatedWake = LoomdManagedWake | { outcome: 'launch-refused' }

/** Start only proven-stopped active slots; leave live or unverifiable processes alone. */
export function wakeStoppedManagedLoomd(
  options: LoomdSlotOptions,
  onStarting?: () => void
): Promise<LoomdManagedWake>
/** `mayLaunch` is checked under the fence, at the launch decision itself. */
export function wakeStoppedManagedLoomd(
  options: LoomdSlotOptions,
  onStarting: (() => void) | undefined,
  mayLaunch: () => boolean
): Promise<LoomdManagedGatedWake>
export function wakeStoppedManagedLoomd(
  options: LoomdSlotOptions,
  onStarting: () => void = () => {},
  mayLaunch: () => boolean = () => true
): Promise<LoomdManagedGatedWake> {
  return serializedWake(options, (host) => wakeAfterPrior(options, host, onStarting, mayLaunch))
}

/**
 * WSL's same-version connect: one fence both confirms `expectActive` is still the active slot
 * and starts it if proven stopped. 'replan' means another version is active now; 'fenced' that
 * the fence was busy. Either way the caller takes the full deploy and wake.
 */
export function wakeExpectedLoomdUnderOneFence(
  options: LoomdSlotOptions,
  expectActive: string
): Promise<LoomdManagedWake | { outcome: 'replan' }> {
  return serializedWake(options, async (host) => {
    // An earlier wake's dropped fence is reclaimed only by the full wake, which knows its token.
    if (interruptedWakes.has(host)) {
      return { outcome: 'fenced' }
    }
    // Record ownership before acquisition, as the wake does: a dropped reply leaves a fence only it can reclaim.
    const token = randomUUID()
    interruptedWakes.set(host, token)
    const result = await withLoomdActivationLock(
      options,
      async (): Promise<LoomdManagedWake | { outcome: 'replan' }> => {
        if ((await readLoomdActivationRecord(options)).active !== expectActive) {
          return { outcome: 'replan' }
        }
        const liveness = await slotLiveness(options, loomdSlotDir(options, expectActive))
        if (!loomdLivenessProvenExited(liveness)) {
          return { outcome: liveness === 'LIVE' ? 'serving' : 'unverifiable' }
        }
        const identity = await resolveLoomdSlotIdentity(options, expectActive)
        return { outcome: 'started', readiness: await ensureLoomdSlotServing(options, identity) }
      },
      (): LoomdManagedWake => ({ outcome: 'fenced' }),
      token
    )
    if (interruptedWakes.get(host) === token) {
      interruptedWakes.delete(host)
    }
    return result
  })
}

function serializedWake<T>(
  options: LoomdSlotOptions,
  run: (host: string) => Promise<T>
): Promise<T> {
  const host = wakeHostKey(options)
  // Serialize per host before remote work so reconnect cannot race an earlier wake's unexplained fence.
  const prior = runningWakes.get(host)
  const wake = (async (): Promise<T> => {
    await prior?.catch(() => {})
    return run(host)
  })()
  runningWakes.set(host, wake)
  void wake
    .catch(() => {})
    .finally(() => {
      if (runningWakes.get(host) === wake) {
        runningWakes.delete(host)
      }
    })
  return wake
}

async function wakeAfterPrior(
  options: LoomdSlotOptions,
  host: string,
  onStarting: () => void,
  mayLaunch: () => boolean
): Promise<LoomdManagedGatedWake> {
  const before = await readLoomdActivationRecord(options)
  if (!before.active) {
    return { outcome: 'not-activated' }
  }
  const liveness = await slotLiveness(options, loomdSlotDir(options, before.active))
  if (!loomdLivenessProvenExited(liveness)) {
    await forgetSettledInterruptedWake(options, host, liveness === 'LIVE')
    return { outcome: liveness === 'LIVE' ? 'serving' : 'unverifiable' }
  }
  if (!(await loomdActivationFenceExists(options))) {
    interruptedWakes.delete(host)
  } else if (!(await releaseOwnInterruptedWakeFence(options, host))) {
    // Recovery can relaunch the slot, so a refused launch skips it too.
    if (!mayLaunch()) {
      return { outcome: 'launch-refused' }
    }
    const recovered = await recoverAbandonedFence(options, onStarting)
    if (recovered) {
      return recovered
    }
  }
  // Record ownership before acquisition: dropped replies can leave fences only this token can reclaim.
  const token = randomUUID()
  interruptedWakes.set(host, token)
  const result = await withLoomdActivationLock(
    options,
    async (): Promise<LoomdManagedGatedWake> => {
      // Other clients may change the active slot; reread under the fence.
      const active = (await readLoomdActivationRecord(options)).active
      if (!active) {
        return { outcome: 'not-activated' }
      }
      if (!mayLaunch()) {
        return { outcome: 'launch-refused' }
      }
      const identity = await resolveLoomdSlotIdentity(options, active)
      onStarting()
      return { outcome: 'started', readiness: await ensureLoomdSlotServing(options, identity) }
    },
    (): LoomdManagedWake => ({ outcome: 'fenced' }),
    token
  )
  if (interruptedWakes.get(host) === token) {
    interruptedWakes.delete(host)
  }
  return result
}

/** Recover abandoned journals under stale, previous-boot or proven-exited fences; busy runs retain ownership. */
async function recoverAbandonedFence(
  options: LoomdSlotOptions,
  onStarting: () => void
): Promise<LoomdManagedWake | null> {
  const recovery = await recoverInterruptedLoomdActivation(options)
  switch (recovery.outcome) {
    case 'none':
      return null
    case 'pending':
      return { outcome: 'fenced' }
    case 'refused': {
      // A failed launch inside recovery is still a failed run.
      const failure = recovery.launchFailure ? { launchFailure: recovery.launchFailure } : {}
      // Retry unverifiable recovery at the next fence check, as with a busy owner.
      return recovery.code === LOOMD_RECOVERY_UNVERIFIABLE_CODE
        ? { outcome: 'fenced', ...failure }
        : { outcome: 'recovery-refused', reason: recovery.reason, ...failure }
    }
    case 'recovered':
      if (!recovery.readiness) {
        return { outcome: 'not-activated' }
      }
      onStarting()
      return { outcome: 'started', readiness: recovery.readiness }
  }
}

const runningWakes = new Map<string, Promise<unknown>>()

const interruptedWakes = new Map<string, string>()

function wakeOwnerPath(options: LoomdSlotOptions): string {
  return joinRemotePath(
    options.host,
    loomdActivationFenceLockDir(options.host, options.remoteHome),
    LOOMD_FENCE_OWNER_FILENAME
  )
}

function wakeHostKey(options: LoomdSlotOptions): string {
  return `${options.conn.getTarget().id}\0${options.remoteHome}`
}

/**
 * A serving slot skips the fence branch that clears an interrupted wake's token, which would
 * keep the one-fence wake off until restart. Forget it once its fence is gone or another owner's;
 * an unanswered probe proves neither, so the token stays. A fence still ours whose dropped launch
 * did start the slot (proven LIVE, no journal) is released, or deploys would wait for it to age out.
 */
async function forgetSettledInterruptedWake(
  options: LoomdSlotOptions,
  host: string,
  slotLive: boolean
): Promise<void> {
  const token = interruptedWakes.get(host)
  if (!token) {
    return
  }
  try {
    const owner = (await loomdActivationFenceExists(options))
      ? await readBoundedLoomdRemoteRecord(options, wakeOwnerPath(options), 64)
      : null
    const ours = owner?.state === 'present' && owner.raw.trim() === token
    if (ours && slotLive && !(await readLoomdActivationTransaction(options))) {
      // The release command re-proves the owner token on the host before removing anything.
      await releaseLoomdActivationFence(options, token)
    } else if (ours || owner?.state === 'absent') {
      return
    }
    if (interruptedWakes.get(host) === token) {
      interruptedWakes.delete(host)
    }
  } catch {
    // Unverifiable: keep the token for the next wake.
  }
}

/** Reclaim only this client's journal-free interrupted fence after proving slot exit. */
async function releaseOwnInterruptedWakeFence(
  options: LoomdSlotOptions,
  host: string
): Promise<boolean> {
  const token = interruptedWakes.get(host)
  if (!token || (await readLoomdActivationTransaction(options))) {
    return false
  }
  // A new owner may not have written its token yet; absence cannot prove this fence ours.
  const owner = await readBoundedLoomdRemoteRecord(options, wakeOwnerPath(options), 64)
  if (owner.state !== 'present' || owner.raw.trim() !== token) {
    interruptedWakes.delete(host)
    return false
  }
  await releaseLoomdActivationFence(options, token)
  interruptedWakes.delete(host)
  return true
}
