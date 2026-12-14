import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { redactRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type {
  LoomdManagedDeployResult,
  LoomdManagedPastLiveTerminals
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'

import { materializeLoomdArtifact } from '../../loomd/artifact-slots/loomd-artifact-materializer'
import { holdWslForSshUpgrade } from '../../wsl/execution/wsl-ssh-upgrade-hold'
import { wakeAlreadyActiveLoomd } from './loomd-already-active-wake'
import {
  clearManagedLoomdUpdateDeferral,
  recordManagedLoomdUpdateDeferral
} from './loomd-managed-update-deferrals'

import {
  isForceableLoomdDeferral,
  managedLoomdSlot,
  probeManagedLoomdReadiness,
  resolveLinkedLoomdContext
} from './loomd-managed-runtime-context'

import type { requireManagedLoomdEnvironment } from './loomd-managed-runtime-context'

import type { LoomdRemoteContext } from '../install/loomd-remote-context'
import { deployLoomd } from '../install/loomd-remote-deploy'
import type { LoomdDeployOptions } from '../install/loomd-remote-deploy'
import type { LoomdUpdateForce } from '../activation/loomd-update-plan'
import { LOOMD_ACTIVATION_POLICY_REFUSED_CODE } from '../activation/loomd-installed-activation'
import {
  pruneManagedLoomdVersions,
  pruneSupersededLoomdCandidates
} from './loomd-managed-version-gc'

import { clearLoomdUpdateFailedThisLaunch } from './loomd-managed-update-failure-memory'
import {
  admitConfirmedIncumbent,
  admitLoomdRecordForIntent,
  managedLoomdUpdateForce
} from './loomd-managed-update-decision'
import { collectManagedTerminalCensus } from './loomd-terminal-census-client'
import { updateTerminalCounts } from '../activation/loomd-fenced-stop'
import { refreshMaintainedLoomdPairing } from './loomd-maintenance-pairing-refresh'
import type { LifecycleArgs } from './loomd-managed-lifecycle'
import { withManagedLoomdLifecycle, followLaunchedServerPort } from './loomd-managed-lifecycle'

export async function updateManagedLoomdEnvironment(
  userDataPath: string,
  args: LifecycleArgs & {
    force?: boolean
    pastLiveTerminals?: LoomdManagedPastLiveTerminals
    endInProcessTerminals?: boolean
  }
): Promise<LoomdManagedDeployResult> {
  const { pastLiveTerminals } = args
  // Update anyway keeps Update's version admission even if a caller also passed force.
  const intent = args.force && !pastLiveTerminals ? 'force' : 'update'
  return await withManagedLoomdLifecycle(userDataPath, args.selector, async (managed) => {
    const admitIntent = admitLoomdRecordForIntent(intent, getAppEnvironment().getVersion())
    // Checked under the host fence: another desktop may have activated a build since the confirm.
    const admitRecord: NonNullable<LoomdDeployOptions['admitRecord']> = pastLiveTerminals
      ? admitConfirmedIncumbent(admitIntent, pastLiveTerminals.incumbentVersion)
      : admitIntent
    // A confirmed uncounted census needs full force, which still requires proof no daemon is running.
    const force = managedLoomdUpdateForce(args)
    const result = await runManagedLoomdUpdate(
      userDataPath,
      managed,
      await resolveLinkedLoomdContext(managed.environment, managed.deployment, args.signal),
      { signal: args.signal, force, admitRecord }
    )
    // A completed manual update clears automatic failure suppression; deferred attempts do not.
    if (result.outcome !== 'deferred') {
      clearLoomdUpdateFailedThisLaunch({ kind: 'ssh', id: managed.deployment.sshTargetId })
    }
    return result
  })
}

export async function runManagedLoomdUpdate(
  userDataPath: string,
  { environment, deployment }: Awaited<ReturnType<typeof requireManagedLoomdEnvironment>>,
  context: LoomdRemoteContext,
  args: {
    force?: LoomdUpdateForce
    signal?: AbortSignal
    localLoomdDir?: string
    admitRecord?: LoomdDeployOptions['admitRecord']
  }
): Promise<LoomdManagedDeployResult> {
  const { signal } = args
  // Windows can idle out a loopback WSL distro mid-upload; keep it running for this update.
  const hold = await holdWslForSshUpgrade(context, signal)
  try {
    signal?.throwIfAborted()
    const { countFirst, ...recount } = updateTerminalCounts((options) =>
      collectManagedTerminalCensus(
        userDataPath,
        environment,
        context.activationRecord,
        undefined,
        options
      )
    )
    const census = await countFirst()
    const localLoomdDir =
      args.localLoomdDir ?? (await materializeLoomdArtifact(context.serverTarget, { signal }))
    const slot = managedLoomdSlot(context, deployment.remotePort, signal)
    const result = await deployLoomd({
      ...slot,
      localLoomdDir,
      target: context.serverTarget,
      census,
      ...recount,
      censusRecord: context.activationRecord,
      force: args.force,
      appVersion: getAppEnvironment().getVersion(),
      ...(args.admitRecord ? { admitRecord: args.admitRecord } : {})
    })
    if (result.outcome === 'installed-not-activated') {
      const deferral = {
        outcome: 'deferred' as const,
        candidateVersion: result.fullVersion,
        code: result.code,
        reason: result.reason,
        // Force may override policy deferrals, including a newer host build.
        forceable:
          isForceableLoomdDeferral(result) || result.code === LOOMD_ACTIVATION_POLICY_REFUSED_CODE
      }
      // Policy refusal is final for this host, not a transient update to retry.
      if (result.code !== LOOMD_ACTIVATION_POLICY_REFUSED_CODE) {
        recordManagedLoomdUpdateDeferral(environment.id, deferral, context.activationRecord)
      }
      await pruneSupersededLoomdCandidates(slot, context.serverTarget, result.fullVersion)
      return deferral
    }
    clearManagedLoomdUpdateDeferral(environment.id)
    const alreadyActive = result.outcome === 'already-active'
    const managed = { environmentId: environment.id, hostLabel: context.target.label }
    const started = alreadyActive && (await wakeAlreadyActiveLoomd(slot, managed))
    const readiness = await probeManagedLoomdReadiness(
      context,
      localLoomdDir,
      result.fullVersion,
      signal
    )
    await pruneManagedLoomdVersions({
      slot,
      serverTarget: context.serverTarget,
      activeVersion: result.fullVersion,
      readiness
    })
    const updated = await refreshMaintainedLoomdPairing(userDataPath, environment.id, readiness)
    if (started || result.outcome !== 'already-active') {
      await followLaunchedServerPort(userDataPath, environment.id)
    }
    return {
      outcome: result.outcome === 'already-active' ? 'already-current' : 'updated',
      environment: redactRuntimeEnvironment(updated),
      activeVersion: result.fullVersion
    }
  } finally {
    hold?.release()
  }
}
