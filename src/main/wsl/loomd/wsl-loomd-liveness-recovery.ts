/** C4 recovery uses bounded relaunch backoff, then census before publishing terminal verdicts. Recovery is never a user action, so it needs a confirmed-running distro and never boots one (E9). */
import { LoomdHostUnsupportedError } from '../../loomd/diagnostics/loomd-host-unavailable'
import {
  LoomdManagedIdentityError,
  LoomdManagedPairingRejectedError
} from '../../managed-server/lifecycle/loomd-managed-tunnel-identity'
import type { LoomdTerminalCensus } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import { wslHostStatusDetailText } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-failure-copy'
import type { WslRunningDistrosRead } from '../discovery/wsl-background-distro-gate'
import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslLoomdConnection } from './wsl-loomd-connection-types'
import type { WslLoomdConnectOptions } from './wsl-loomd-connection'
import type { WslLoomdConnectionStatus } from './wsl-loomd-connection-status'
import type { WslLivenessVerdict } from './wsl-loomd-liveness-verdict'
import type { WslLoomdReconnectBackoff } from './wsl-loomd-reconnect-backoff'

export type WslLoomdRecoveryReason = 'loomd-exited' | 'distro-restarted' | 'distro-stopped'

export type WslLoomdRecoveryContext = {
  distro: string
  backoff: WslLoomdReconnectBackoff
  now: () => number
  /** False once the distro stopped being supervised or a newer recovery took over. */
  current: () => boolean
  wait: (delayMs: number) => Promise<void>
  publish: (status: WslLoomdConnectionStatus) => void
  ensure: (options: WslLoomdConnectOptions) => Promise<WslLoomdConnection>
  collectCensus: (connection: WslLoomdConnection) => Promise<LoomdTerminalCensus>
  /** Records the new loomd's identity and holds a fresh watch. */
  arm: (connection: WslLoomdConnection) => Promise<void>
  readRunning: () => Promise<WslRunningDistrosRead>
}

/** Ends ready, failed, or with the verdict the background gate found instead (returned). */
export async function recoverWslLoomd(
  context: WslLoomdRecoveryContext,
  reason: WslLoomdRecoveryReason
): Promise<WslLivenessVerdict | null> {
  const terminals = reason === 'loomd-exited' ? 'unverifiable' : 'exited'
  for (;;) {
    const decision = context.backoff.next(context.now())
    if (decision.kind === 'give-up') {
      const gaveUp = wslHostStatusDetailText('restartGaveUp', {
        distro: context.distro,
        count: decision.attempts
      })
      context.publish({
        state: 'failed',
        reason: gaveUp.text,
        reasonCode: gaveUp.code,
        reasonParams: gaveUp.params,
        terminals
      })
      return null
    }
    const reconnecting = {
      state: 'reconnecting',
      reason,
      attempt: decision.attempt,
      terminals
    } as const
    context.publish({ ...reconnecting, retryInMs: decision.delayMs })
    await context.wait(decision.delayMs)
    if (!context.current()) {
      return null
    }
    const gate = backgroundRecoveryGate(await context.readRunning(), context.distro)
    if (gate || !context.current()) {
      return gate
    }
    try {
      const connection = await context.ensure({
        status: {
          pending: { ...reconnecting, retryInMs: null },
          ready: { ...reconnecting, reason: 'census', retryInMs: null }
        }
      })
      if (!context.current()) {
        return null
      }
      // Recount before marking terminals; the daemon may have preserved all sessions across loomd loss.
      const census = await context.collectCensus(connection)
      await context.arm(connection)
      if (context.current()) {
        context.publish({ state: 'ready', census })
      }
      return null
    } catch (error) {
      console.warn(
        `[wsl] reconnect to ${context.distro} failed:`,
        error instanceof Error ? error.message : error
      )
      if (!context.current()) {
        return null
      }
      // Provably final (unsupported distro, changed account, sealed refusals); an unclassified `foreign` answer may be a restart, so it backs off.
      if (
        error instanceof LoomdHostUnsupportedError ||
        error instanceof LoomdManagedPairingRejectedError ||
        (error instanceof LoomdManagedIdentityError &&
          (error.sealed || error.kind === 'replaced-server'))
      ) {
        context.publish({ state: 'failed', reason: error.message, terminals })
        return null
      }
    }
  }
}

/** null lets a background recovery go ahead: the distro is confirmed running. */
export function backgroundRecoveryGate(
  running: WslRunningDistrosRead,
  distro: string
): WslLivenessVerdict | null {
  if (running.status !== 'confirmed') {
    return { kind: 'unverifiable', reason: 'running-list-unavailable' }
  }
  const key = wslDistroHolderKey(distro)
  return running.distros.some((candidate) => wslDistroHolderKey(candidate) === key)
    ? null
    : { kind: 'distro-stopped', corroborated: false }
}
