// Whether agy may hold a login here, read without a prompt, so Loom never starts agy where its
// keyring lookup could raise an unlock dialog.

import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { antigravityKeyringFallbackMarker } from './native-credential-backend'
import {
  antigravityUsesFileStoreAsync,
  reconcileAbandonedAntigravityCredentialSwitch
} from './native-file-credentials'
import {
  hasCrossProcessAntigravityCredentialSwitch,
  waitForAntigravityCredentialSwitchSettlement
} from './native-file-credential-switch-wait'
import { readAntigravityMacOSCredentialPresence } from './native-macos-credentials'
import { hasAntigravityLinuxCredential } from './native-linux-credentials'
import { hasAntigravityWindowsCredential } from './native-windows-credentials'

export type AgyCredentialPresence = 'present' | 'absent' | 'locked'

export type AgyCredentialPresenceOptions = {
  env?: NodeJS.ProcessEnv
  /** True for chat readiness probes; false for background usage polling so a stale marker never spawns agy without a stored login. */
  trustKeyringFallbackMarker?: boolean
  /** A background usage probe must never repair or replace credentials. */
  readOnly?: boolean
  signal?: AbortSignal
}

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false
  )

export async function agyCredentialPresence(
  homePath: string,
  options: AgyCredentialPresenceOptions = {}
): Promise<AgyCredentialPresence> {
  const {
    env: envInput = process.env,
    trustKeyringFallbackMarker = true,
    readOnly = false,
    signal
  } = options
  if (signal?.aborted) {
    return 'locked'
  }
  // After a keyring timeout agy may use either store, so the ACP readiness probe decides.
  if (trustKeyringFallbackMarker && (await exists(antigravityKeyringFallbackMarker(homePath)))) {
    return 'present'
  }
  const tokenPath = join(homePath, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
  const tokenFile = async (): Promise<AgyCredentialPresence> => {
    if (await exists(tokenPath)) {
      return 'present'
    }
    if (process.platform === 'win32') {
      return 'absent'
    }
    const settlement = await waitForAntigravityCredentialSwitchSettlement(tokenPath, signal)
    if (settlement === 'pending') {
      if (readOnly) {
        return 'locked'
      }
      const recovery = await reconcileAbandonedAntigravityCredentialSwitch(tokenPath)
      if (recovery.status !== 'reconciled' || signal?.aborted) {
        return 'locked'
      }
    } else if (settlement !== 'settled') {
      return 'locked'
    }
    if (await exists(tokenPath)) {
      return 'present'
    }
    return (await hasCrossProcessAntigravityCredentialSwitch(tokenPath, signal))
      ? 'locked'
      : 'absent'
  }
  // Windows environment names are case-insensitive.
  const env =
    process.platform === 'win32'
      ? Object.fromEntries(
          Object.entries(envInput).map(([key, value]) => [key.toUpperCase(), value])
        )
      : envInput
  // The same store choice agy's credential backends make.
  if (await antigravityUsesFileStoreAsync(env)) {
    return tokenFile()
  }
  if (process.platform === 'darwin') {
    const macPresence = await readAntigravityMacOSCredentialPresence(undefined, { signal })
    // When the keychain item exists in a locked keychain, agy checks it before the file store and would prompt.
    return macPresence === 'absent' ? tokenFile() : macPresence
  }
  if (process.platform === 'win32') {
    const found = await hasAntigravityWindowsCredential(signal).then(
      (present) => (present ? 'present' : 'absent'),
      () => 'unread' as const
    )
    const file = found === 'present' ? 'present' : await tokenFile()
    return file === 'present' ? 'present' : found === 'unread' ? 'locked' : 'absent'
  }
  try {
    return (await hasAntigravityLinuxCredential(signal)) ? 'present' : await tokenFile()
  } catch {
    return 'locked'
  }
}
