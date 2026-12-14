/** loomd prints this before a startup error, so clients can read its verdict from loomd.log. */
export const LOOMD_STARTUP_FAILURE_PREFIX = 'loomd: failed to start:'

// Bounded so a hostile log tail cannot backtrack quadratically.
const HELD_DATA_ROOT_OWNER =
  /\(pid ([1-9][0-9]*), started ([^)\n]{1,64})\) already owns the data root/u

export type HeldDataRootOwner = {
  pid: string
  startedAt: string | null
}

/** The pid and acquiredAt timestamp loomd named when the log's last startup failure refused a held data root. */
export function heldDataRootOwnerFromLoomdLog(log: string): HeldDataRootOwner | null {
  const last = log.lastIndexOf(LOOMD_STARTUP_FAILURE_PREFIX)
  if (last === -1) {
    return null
  }
  const failure = log.slice(last)
  // Node prints the refusal's own `code` property after its stack; transient lock_held races name no owner.
  if (!failure.includes("code: 'loomd_instance_lock_held'")) {
    return null
  }
  const match = HELD_DATA_ROOT_OWNER.exec(failure)
  if (!match) {
    return null
  }
  const rawStartedAt = match[2].trim()
  return {
    pid: match[1],
    startedAt: rawStartedAt && rawStartedAt !== 'unknown' ? rawStartedAt : null
  }
}
