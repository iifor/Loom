// The Loom web console, where team and admin settings are managed. The desktop only links to it;
// main opens the page in the system browser through a single-use ticket URL from auth.
import type { LoomProfileAuthStatus } from './loom-profiles/loom-profiles'

/** The capability auth sets for accounts that can use the web console. */
export const LOOM_CLOUD_CONSOLE_CAPABILITY = 'billing'

const LOOM_CLOUD_CONSOLE_SECTIONS = ['home'] as const
export type LoomCloudConsoleSection = (typeof LOOM_CLOUD_CONSOLE_SECTIONS)[number]

export type LoomCloudConsoleOpenArgs = { section: LoomCloudConsoleSection }

export type LoomCloudConsoleOpenResult =
  /** `ticketError`: a signed-in desktop's ticket failed or pointed off the allowed origins. */
  | { status: 'opened'; signedIn: boolean; ticketError?: 'failed' | 'rejected' }
  | { status: 'unconfigured' }
  | { status: 'failed'; error: string }

export function isLoomCloudConsoleSection(value: unknown): value is LoomCloudConsoleSection {
  return LOOM_CLOUD_CONSOLE_SECTIONS.some((section) => section === value)
}

/** UI only: the console re-checks access server side. */
export function isLoomCloudConsoleAvailable(auth: LoomProfileAuthStatus | null): boolean {
  return (
    auth?.state === 'connected' && auth.capabilities?.flags[LOOM_CLOUD_CONSOLE_CAPABILITY] === true
  )
}
