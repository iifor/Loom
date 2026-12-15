import type { LoomCloudOrgSummary } from './loom-profiles/loom-profiles'

/** Where the host saves its sign-in; sign-in is refused unless it is sealed. */
export type LoomAccountStorage =
  | { kind: 'os-keychain' }
  /** Sealed with a key kept on the host; `warning` is shown at sign-in and in status. */
  | { kind: 'host-key'; warning: string }
  | { kind: 'refused'; reason: string }

/** The host's one Loom account as it reports it to a client. */
export type LoomAccountServerStatus = {
  state: 'signed-in' | 'signed-out' | 'reconnect-required' | 'unconfigured'
  userId?: string
  email?: string
  displayName?: string
  orgId?: string
  orgName?: string
  organizations?: LoomCloudOrgSummary[]
  /** When Loom Cloud last confirmed the session (capability refresh), epoch ms. */
  lastConfirmedAt?: number
  /** Why the host signed out on its own, when it knows. */
  reason?: string
  storage: LoomAccountStorage
}
