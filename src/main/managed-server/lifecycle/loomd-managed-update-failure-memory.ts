// Remember failures only for this session so restarting retries once.
export type LoomdUpdateFailureHost = { kind: 'ssh' | 'wsl'; id: string }

export type LoomdUpdateFailure = { code: string; reason: string }

const failedThisLaunch = new Map<string, LoomdUpdateFailure>()

function key(host: LoomdUpdateFailureHost): string {
  return `${host.kind}:${host.id}`
}

export function recordLoomdUpdateFailedThisLaunch(
  host: LoomdUpdateFailureHost,
  failure: LoomdUpdateFailure
): void {
  failedThisLaunch.set(key(host), failure)
}

export function loomdUpdateFailureThisLaunch(
  host: LoomdUpdateFailureHost
): LoomdUpdateFailure | null {
  return failedThisLaunch.get(key(host)) ?? null
}

export function loomdUpdateFailedThisLaunch(host: LoomdUpdateFailureHost): boolean {
  return failedThisLaunch.has(key(host))
}

export function clearLoomdUpdateFailedThisLaunch(host: LoomdUpdateFailureHost): void {
  failedThisLaunch.delete(key(host))
}
