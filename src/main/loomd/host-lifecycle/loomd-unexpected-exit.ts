import { uptime } from 'node:os'
import type { LoomdUnexpectedExit } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-unexpected-exit'
import type { LoomdLockRecord } from '../instance-lock/loomd-instance-lock-record'

/** A reclaimed loomd lock from this boot means that run died; without boot evidence a reboot cannot be ruled out. */
export function reclaimedUnexpectedExit(
  holder: LoomdLockRecord,
  self: Pick<LoomdLockRecord, 'bootId'>,
  // Linux reads the kernel boot time; elsewhere the OS uptime gives it.
  bootStartedAtMs: number = Date.now() - uptime() * 1000
): LoomdUnexpectedExit | null {
  const sameBoot =
    holder.bootId && self.bootId
      ? holder.bootId === self.bootId
      : Date.parse(holder.acquiredAt) >= bootStartedAtMs
  return holder.role !== 'desktop' && sameBoot
    ? { pid: holder.pid, version: holder.version, acquiredAt: holder.acquiredAt }
    : null
}

let previousUnexpectedExit: LoomdUnexpectedExit | null = null
let runFailed = false

/** A fatal stop keeps the instance lock, so the next start reports this run as unexpected. */
export function markLoomdRunFailed(): void {
  runFailed = true
}

export function loomdRunFailed(): boolean {
  return runFailed
}

/** Set once from the startup lock acquisition, before readiness publishes health. */
export function recordLoomdPreviousUnexpectedExit(exit: LoomdUnexpectedExit | null): void {
  previousUnexpectedExit = exit
}

export function loomdPreviousUnexpectedExit(): LoomdUnexpectedExit | null {
  return previousUnexpectedExit
}
