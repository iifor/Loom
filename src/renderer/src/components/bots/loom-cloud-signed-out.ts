// Whether a bot's Loom Cloud features wait on this window's Loom sign-in.
import { useAppStore } from '@/store'
import { useBotHostConnectorStatus } from '@/lib/bot-catalog'
import { loomCloudNeedsSignIn } from '../../../../shared/bots/host-loom-sign-in'
import type { LoomProfileAuthStatus } from '../../../../shared/loom-profiles/loom-profiles'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

function signedOut(status: LoomProfileAuthStatus | null): boolean {
  return status?.state === 'local' || status?.state === 'reconnect-required'
}

/** `useLoomCloudSignedOut` for code outside React. */
export function readLoomCloudSignedOut(hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID): boolean {
  return (
    hostId === LOCAL_EXECUTION_HOST_ID && signedOut(useAppStore.getState().loomProfileAuthStatus)
  )
}

/**
 * Whether Loom Cloud features of `hostId`'s bots wait on this window's sign-in. Only this computer's:
 * Sign in here signs in this desktop, never a paired server.
 */
export function useLoomCloudSignedOut(hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID): boolean {
  return useAppStore(
    (state) => hostId === LOCAL_EXECUTION_HOST_ID && signedOut(state.loomProfileAuthStatus)
  )
}

/**
 * Whether this computer's bots wait on its Loom sign-in: signed out, or signed in with a sign-in Loom
 * Cloud refuses (its bots.list connector status), which only signing in again fixes.
 */
export function useLoomCloudNeedsSignIn(): boolean {
  const signedOut = useLoomCloudSignedOut(LOCAL_EXECUTION_HOST_ID)
  const connector = useBotHostConnectorStatus(LOCAL_EXECUTION_HOST_ID)
  return signedOut || loomCloudNeedsSignIn(connector)
}
