import { BrowserWindow } from 'electron'
import {
  LOOM_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  LOOM_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL,
  type LoomCloudSignInProgress
} from '../../../shared/loom-profiles/loom-profiles'
import {
  getActiveManagedAuthGate,
  getActiveManagedOfflineGraceExpiryAt,
  getActiveTeamCapabilities,
  onTeamCapabilitiesInvalidated
} from '../../loom-profiles/cloud-auth/active-team-capabilities'

function broadcast(channel: string, ...args: unknown[]): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) {
      continue
    }
    try {
      window.webContents.send(channel, ...args)
    } catch {
      // A renderer can disappear between isDestroyed() and send().
    }
  }
}

export function broadcastLoomProfileAuthStatusChanged(): void {
  broadcast(LOOM_PROFILE_AUTH_STATUS_CHANGED_CHANNEL)
}

const MAX_TIMEOUT_MS = 2_147_483_647

export function broadcastTeamPolicyChanges(): void {
  const snapshot = (): string => {
    const team = getActiveTeamCapabilities()
    const gate = getActiveManagedAuthGate()
    return JSON.stringify([team?.teamPolicy, team?.flags, gate?.blocked, gate?.reason])
  }
  let previous = snapshot()
  let graceTimer: ReturnType<typeof setTimeout> | undefined

  const scheduleGraceExpiryCheck = (): void => {
    clearTimeout(graceTimer)
    graceTimer = undefined
    const expiryAt = getActiveManagedOfflineGraceExpiryAt()
    if (expiryAt === undefined) {
      return
    }
    const delayMs = Math.min(Math.max(expiryAt - Date.now() + 1_000, 1_000), MAX_TIMEOUT_MS)
    graceTimer = setTimeout(() => {
      graceTimer = undefined
      const next = snapshot()
      if (next !== previous) {
        previous = next
        broadcastLoomProfileAuthStatusChanged()
      }
      scheduleGraceExpiryCheck()
    }, delayMs)
    graceTimer.unref?.()
  }

  onTeamCapabilitiesInvalidated(() => {
    const next = snapshot()
    if (next !== previous) {
      previous = next
      broadcastLoomProfileAuthStatusChanged()
    }
    scheduleGraceExpiryCheck()
  })
  scheduleGraceExpiryCheck()
}

export function broadcastLoomProfileSignInProgressChanged(
  progress: LoomCloudSignInProgress | null
): void {
  broadcast(LOOM_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, progress)
}
