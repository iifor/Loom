// Target claims preserve environment identity so interrupted deploys resume the same registration.
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { randomUUID } from 'node:crypto'
import { assertRuntimeEnvironmentNotReconciling } from '../../../shared/remote-runtime/host-catalog/runtime-environment-reconciliation-record'
import { listEnvironments } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { addManagedLoomdEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-managed-loomd-store'
import {
  getLoomdSshDeployment,
  redactRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  LOOMD_MANAGED_REMOTE_PORT,
  type LoomdManagedDeferral,
  type LoomdManagedDeployResult
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import { getManagedLoomdFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-loomd-ssh-owner'
import { runTargetLifecycle } from '../../ipc/ssh/ssh-target-lifecycle-queue'
import { materializeLoomdArtifact } from '../../loomd/artifact-slots/loomd-artifact-materializer'
import {
  closeLoomdManagedTunnel,
  ensureLoomdManagedTunnel,
  startLoomdManagedTunnel
} from './loomd-managed-tunnel'
import { recoverInterruptedLoomdActivation } from '../activation/loomd-activation-recovery'
import { wakeAlreadyActiveLoomd } from './loomd-already-active-wake'
import { readLoomdActivationRecord } from '../activation/loomd-activation-record-store'
import { resolveLoomdRemoteContext, type LoomdRemoteContext } from '../install/loomd-remote-context'
import { deployLoomd } from '../install/loomd-remote-deploy'
import { holdWslForSshUpgrade } from '../../wsl/execution/wsl-ssh-upgrade-hold'
import {
  adoptRunningLoomdVersion,
  type LoomdRunningAdoption
} from '../activation/loomd-running-version-adoption'
import { readLocalFullVersion } from '../install/remote-versioned-install'

import { LOOMD_ACTIVATION_POLICY_REFUSED_CODE } from '../activation/loomd-installed-activation'
import { pruneManagedLoomdVersions } from './loomd-managed-version-gc'
import { tunneledLoomdPairingCode } from './loomd-tunneled-pairing'
import { resolveLoomdMigrationFence } from '../../ssh/migration-source/loomd-migration-source-fence'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { findCollidingEnvironmentName } from '../../../shared/remote-runtime/host-catalog/runtime-environment-name-collision'
import { deployedLoomdTunnelChecks } from './loomd-managed-tunnel-identity'
import {
  isForceableLoomdDeferral,
  managedLoomdDeployPolicy,
  managedLoomdSlot,
  probeManagedLoomdReadiness,
  requireManagedLoomdInfrastructure
} from './loomd-managed-runtime-context'

export async function createManagedLoomdEnvironment(
  userDataPath: string,
  args: {
    name: string
    sshTargetId: string
    force?: boolean
    signal?: AbortSignal
    migration?: boolean
  }
): Promise<LoomdManagedDeployResult> {
  return runTargetLifecycle(args.sshTargetId, async () => {
    const { connectionManager, targetStore, claims } = requireManagedLoomdInfrastructure()
    const environmentId =
      getManagedLoomdFenceEnvironmentId(targetStore.getTarget(args.sshTargetId)) ?? randomUUID()
    // Duplicate/name checks before an add: a crash-zeroed list (#18766) must read as empty here.
    const environments = await listEnvironments(userDataPath, { recoverBlankStore: true })
    const registered = environments.find((entry) => entry.id === environmentId)
    if (registered) {
      assertRuntimeEnvironmentNotReconciling(registered)
      if (getLoomdSshDeployment(registered)?.sshTargetId !== args.sshTargetId) {
        throw new Error('The SSH target is owned by a server that is not deployed on it.')
      }
    }
    const namesake = findCollidingEnvironmentName(
      environments.filter((entry) => entry.id !== environmentId),
      args.name
    )
    if (namesake) {
      throw new Error(`A server named "${namesake.name}" already exists.`)
    }
    const current = targetStore.getTarget(args.sshTargetId)
    if (args.migration) {
      assertMigrationFence(userDataPath, current, environmentId, args.name)
    }
    const claimed = claims.claim(args.sshTargetId, environmentId, {
      ...(args.migration ? {} : { deployName: args.name }),
      ownerRecorded:
        Boolean(args.migration) || Boolean(current?.loomdProvisioning) || Boolean(registered)
    })
    await claims.flush(args.signal)
    const targetGeneration = claimed.generation
    if (targetGeneration === undefined) {
      throw new Error('The SSH registration for this host’s Loom server has no durable generation.')
    }
    if (registered && getLoomdSshDeployment(registered)?.sshTargetGeneration !== targetGeneration) {
      throw new Error('The saved Loom server for this host has a stale SSH target generation.')
    }
    let environmentRegistered = false
    try {
      const connection = await connectionManager.connect(claimed)
      let context = await resolveLoomdRemoteContext(claimed, connection, args.signal)
      const slot = managedLoomdSlot(context, LOOMD_MANAGED_REMOTE_PORT, args.signal)
      const recovery = await recoverInterruptedLoomdActivation(slot)
      if (recovery.outcome === 'pending' || recovery.outcome === 'refused') {
        throw new Error(recovery.reason)
      }
      if (recovery.outcome === 'recovered') {
        context = { ...context, activationRecord: await readLoomdActivationRecord(slot) }
      }
      if (registered) {
        environmentRegistered = true
        const current = await ensureLoomdManagedTunnel(userDataPath, registered.id)
        const activeVersion = context.activationRecord.active
        if (!activeVersion) {
          throw new Error('This host’s Loom server has no active runtime version.')
        }
        return {
          outcome: 'already-current',
          environment: redactRuntimeEnvironment(current),
          activeVersion
        }
      }
      const localLoomdDir = await materializeLoomdArtifact(context.serverTarget, {
        signal: args.signal
      })
      // Adopt before upload: only the paired incumbent can count terminals; redeploy would defer.
      const localVersion = readLocalFullVersion(localLoomdDir)
      const adopted = args.force
        ? null
        : await adoptRunningLoomdVersion(slot, context.activationRecord, localVersion)
      const { active } = context.activationRecord
      if (!adopted && !args.force && active && active !== localVersion) {
        // Wake may observe a peer's changed record; census admission must use that same record.
        context = { ...context, activationRecord: await readLoomdActivationRecord(slot) }
      }
      const serving: DeployedLoomd | LoomdManagedDeferral =
        adopted ??
        (await deployOwnLoomd(context, { ...slot, conn: connection }, localLoomdDir, args))
      if ('outcome' in serving) {
        return serving
      }
      // Read the bound port: the preferred port may belong to another host process.
      const tunnel = deployedLoomdTunnelChecks(serving.readiness, serving.reprobe)
      const localPort = await startLoomdManagedTunnel(
        environmentId,
        claimed,
        connection,
        tunnel.remotePort,
        { ...tunnel, preferredPort: LOOMD_MANAGED_REMOTE_PORT }
      )
      const environment = await addManagedLoomdEnvironment(userDataPath, {
        id: environmentId,
        name: args.name,
        pairingCode: tunneledLoomdPairingCode(tunnel.readiness(), localPort),
        loomdDeployment: {
          sshTargetId: claimed.id,
          sshTargetGeneration: targetGeneration,
          localPort,
          remotePort: LOOMD_MANAGED_REMOTE_PORT
        }
      })
      environmentRegistered = true
      return {
        outcome: serving.created ? 'created' : 'already-current',
        environment: redactRuntimeEnvironment(environment),
        activeVersion: serving.version
      }
    } finally {
      if (!environmentRegistered) {
        await closeLoomdManagedTunnel(environmentId).catch(() => undefined)
      }
    }
  })
}

type DeployedLoomd = LoomdRunningAdoption & { created?: true }

async function deployOwnLoomd(
  context: LoomdRemoteContext<SshTarget>,
  slot: ReturnType<typeof managedLoomdSlot>,
  localLoomdDir: string,
  args: { force?: boolean; signal?: AbortSignal }
): Promise<DeployedLoomd | LoomdManagedDeferral> {
  // Windows can idle out a loopback WSL distro mid-upload; keep it running for this deploy.
  const hold = await holdWslForSshUpgrade(context, args.signal)
  try {
    return await deployHeldLoomd(context, slot, localLoomdDir, args)
  } finally {
    hold?.release()
  }
}

async function deployHeldLoomd(
  context: LoomdRemoteContext<SshTarget>,
  slot: ReturnType<typeof managedLoomdSlot>,
  localLoomdDir: string,
  args: { force?: boolean; signal?: AbortSignal }
): Promise<DeployedLoomd | LoomdManagedDeferral> {
  const appVersion = getAppEnvironment().getVersion()
  const deployResult = await deployLoomd({
    ...slot,
    localLoomdDir,
    target: context.serverTarget,
    ...managedLoomdDeployPolicy(context, appVersion, args.force ? 'force' : 'connect'),
    force: args.force,
    appVersion
  })
  if (deployResult.outcome === 'installed-not-activated') {
    return {
      outcome: 'deferred',
      candidateVersion: deployResult.fullVersion,
      code: deployResult.code,
      reason: deployResult.reason,
      forceable:
        isForceableLoomdDeferral(deployResult) ||
        deployResult.code === LOOMD_ACTIVATION_POLICY_REFUSED_CODE
    }
  }
  if (deployResult.outcome === 'already-active') {
    await wakeAlreadyActiveLoomd(slot)
  }
  const reprobe = () =>
    probeManagedLoomdReadiness(context, localLoomdDir, deployResult.fullVersion, args.signal)
  const readiness = await reprobe()
  await pruneManagedLoomdVersions({
    slot,
    serverTarget: context.serverTarget,
    activeVersion: deployResult.fullVersion,
    readiness
  })
  return {
    version: deployResult.fullVersion,
    readiness,
    reprobe,
    ...(deployResult.outcome === 'already-active' ? {} : { created: true as const })
  }
}

function assertMigrationFence(
  userDataPath: string,
  target: SshTarget | undefined,
  environmentId: string,
  name: string
): void {
  const fence = target ? resolveLoomdMigrationFence(userDataPath, target) : null
  if (
    fence?.state !== 'fenced' ||
    fence.cutover.destinationEnvironmentId !== environmentId ||
    fence.cutover.destinationName !== name
  ) {
    throw new Error('loomd_migration_fence_required')
  }
}
