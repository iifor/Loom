import type { LoomdManagedRestartResult } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import {
  loomdLaunchSshSessionProbeCommand,
  parseLoomdLaunchSshSession,
  recordsLoomdLaunchSshSession,
  type LoomdLaunchSshSession
} from '../install/loomd-launch-ssh-session'
import { withManagedLoomdLifecycle } from './loomd-managed-lifecycle'
import {
  managedLoomdInstallDir,
  managedLoomdSlot,
  requireManagedLoomdEnvironment,
  requireManagedLoomdInfrastructure,
  resolveLinkedLoomdContext
} from './loomd-managed-runtime-context'
import { resolveLoomdRemoteContext } from '../install/loomd-remote-context'

import { rebuildLoomdManagedTunnel } from './loomd-managed-tunnel'
import { wakeStoppedManagedLoomd } from './loomd-managed-wake'
import { loomdSlotDir } from '../activation/loomd-recovery-slot'
import { execLoomdRemote } from '../install/loomd-remote-runtime-control'
import { collectManagedTerminalCensus } from './loomd-terminal-census-client'
import { updateTerminalCounts } from '../activation/loomd-fenced-stop'
import { stopIdleLoomdForRestart } from './loomd-idle-restart-stop'

export async function readManagedLoomdLaunchSshSession(
  userDataPath: string,
  environmentId: string
): Promise<LoomdLaunchSshSession> {
  const { deployment } = await requireManagedLoomdEnvironment(userDataPath, environmentId)
  const { connectionManager, targetStore } = requireManagedLoomdInfrastructure()
  const target = targetStore.getTarget(deployment.sshTargetId)
  // Background checks must not reconnect hosts the user left.
  const connection =
    target && connectionManager.getState(target.id)?.status === 'connected'
      ? (connectionManager.getConnection(target.id) ?? null)
      : null
  if (!target || !connection) {
    return 'unverifiable'
  }
  const context = await resolveLoomdRemoteContext(target, connection)
  if (!recordsLoomdLaunchSshSession(context.host)) {
    return 'not-applicable'
  }
  const active = context.activationRecord.active
  if (!active) {
    return 'not-recorded'
  }
  return parseLoomdLaunchSshSession(
    await execLoomdRemote(
      { conn: context.connection, host: context.host },
      loomdLaunchSshSessionProbeCommand(
        context.host,
        managedLoomdInstallDir(context, active),
        context.userDataDir
      )
    )
  )
}

/** Restart only without terminals: surviving daemons retain the old SSH-session attribution. */
export async function restartManagedLoomdEnvironment(
  userDataPath: string,
  selector: string
): Promise<LoomdManagedRestartResult> {
  return await withManagedLoomdLifecycle(
    userDataPath,
    selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedLoomdContext(environment, deployment)
      if (!context.activationRecord.active) {
        return { outcome: 'not-restarted', reason: 'This host has no activated Loom server.' }
      }
      const counts = updateTerminalCounts((options) =>
        collectManagedTerminalCensus(
          userDataPath,
          environment,
          context.activationRecord,
          undefined,
          options
        )
      )
      // Reject live terminals before waiting for the host lock.
      const census = await counts.countFirst()
      if (census.liveSessions !== 0) {
        return {
          outcome: 'terminals-running',
          liveSessions: census.liveSessions,
          liveRelays: census.liveRelays
        }
      }
      const slot = managedLoomdSlot(context, deployment.remotePort)
      const stopped = await stopIdleLoomdForRestart(slot, counts)
      if (stopped.state === 'terminals-running') {
        return {
          outcome: 'terminals-running',
          liveSessions: stopped.liveSessions,
          liveRelays: stopped.liveRelays
        }
      }
      if (stopped.state === 'kept') {
        return { outcome: 'not-restarted', reason: stopped.reason }
      }
      // Wake even when daemon retirement failed: the stopped server cannot serve clients.
      const wake = await wakeStoppedManagedLoomd(slot)
      if (wake.outcome !== 'started' && wake.outcome !== 'serving') {
        return {
          outcome: 'not-restarted',
          reason:
            wake.outcome === 'recovery-refused'
              ? wake.reason
              : `This host’s Loom server stopped but did not start again (${wake.outcome}); reconnect to start it.`
        }
      }
      // Restart may bind a different port than the existing forward.
      await rebuildLoomdManagedTunnel(userDataPath, environment.id)
      const dir = loomdSlotDir(slot, stopped.version)
      if (stopped.state === 'daemon-kept') {
        // A retained daemon keeps old attribution, so preserve the warning.
        return { outcome: 'not-restarted', reason: stopped.reason }
      }
      const session = parseLoomdLaunchSshSession(
        await execLoomdRemote(
          slot,
          loomdLaunchSshSessionProbeCommand(slot.host, dir, slot.userDataDir)
        )
      )
      if (session === 'exited') {
        return {
          outcome: 'not-restarted',
          reason:
            'This host’s Loom server restarted, but its terminals still belong to an SSH session ' +
            'that has ended: its terminal daemon was still running, or this connection opens a ' +
            'new SSH session for each command. Turn on SSH connection reuse for this host if ' +
            'it is off, then restart again.'
        }
      }
      return { outcome: 'restarted', environmentId: environment.id }
    }
  )
}
