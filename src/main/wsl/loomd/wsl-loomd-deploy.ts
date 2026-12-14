import type { WslHostDeferredUpdate } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import type { WslLoomdLaunch, WslLoomdDeployOptions } from './wsl-loomd-launch-contract'
/** D1/D2b/D8 reuse SSH installation, activation journals/fences and admission over wsl.exe. C5 pairs through the reported loopback port. */
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { LOOMD_MANAGED_REMOTE_PORT } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import type { ServeReadiness } from '../../server/serve-readiness'
import { recoverInterruptedLoomdActivation } from '../../managed-server/activation/loomd-activation-recovery'
import { readLoomdActivationRecord } from '../../managed-server/activation/loomd-activation-record-store'
import { materializeLoomdArtifact } from '../../loomd/artifact-slots/loomd-artifact-materializer'
import type { LoomdHostTransport } from '../../managed-server/install/loomd-host-transport'
import { loomdBoundPort } from '../../managed-server/lifecycle/loomd-managed-bound-port'
import { managedLoomdSlot } from '../../managed-server/lifecycle/loomd-managed-runtime-context'
import { isWaitingLoomdUpdateDeferral } from '../../managed-server/lifecycle/loomd-managed-auto-update'
import { clearLoomdUpdateFailedThisLaunch } from '../../managed-server/lifecycle/loomd-managed-update-failure-memory'
import type { LoomdUpdateIntent } from '../../managed-server/lifecycle/loomd-managed-update-decision'
import type { LoomdActivationRecord } from '../../managed-server/activation/loomd-activation-record'
import { errorMessage } from '../../../shared/errors/error-message'
import { pruneWslLoomdVersionsUntilClean } from './wsl-loomd-version-gc-memo'
import { pruneSupersededLoomdCandidates } from '../../managed-server/lifecycle/loomd-managed-version-gc'
import { wakeAlreadyActiveLoomd } from '../../managed-server/lifecycle/loomd-already-active-wake'
import { LoomdActiveReadinessError } from '../../managed-server/activation/loomd-active-readiness'
import { WslDistroNotRunningError } from './wsl-loomd-connection-errors'
import { refuseUninstalled } from './wsl-loomd-install-refusal'
import {
  deployLoomd,
  type LoomdDeployOptions
} from '../../managed-server/install/loomd-remote-deploy'
import { isWslMoveUnderwayOnHost } from '../../persistence/moving-wsl-projects/orchestration/wsl-move-running-moves'
import { readLocalFullVersion } from '../../managed-server/install/remote-versioned-install'
import { createWslDistroHolder } from '../discovery/wsl-distro-holder'

import { defaultWslLoomdEnvironmentId, wslLoomdHostTarget } from './wsl-loomd-environment-id'
import { readWslDistroRegistryIdShared } from '../discovery/wsl-distro-registry-id'
import type { WslLoomdHostTarget } from './wsl-loomd-host-target'
import { createWslLoomdHostTransport } from './wsl-loomd-host-transport'
import { holdWslDistroWithContext } from './wsl-loomd-held-context'
import { deployWslLoomdWithOneFence } from './wsl-loomd-one-fence-deploy'
import { removeFailedFreshWslLoomdInstall } from './wsl-loomd-failed-install-removal'
import {
  probeWslActiveLoomd,
  readWslLoomdPid,
  type WslLoomdLaunchMode
} from './wsl-loomd-active-probe'
import { relaunchAsWslHost } from './wsl-loomd-host-relaunch'
import { wslLoomdConnectStateHints } from './wsl-loomd-connect-state-snapshot'
import { readWslLoomdIncumbent, type WslLoomdIncumbent } from './wsl-loomd-incumbent'
import { adoptUnrecordedWslLoomd } from './wsl-loomd-instance-adoption'
import {
  admitWslLoomdLaunch,
  readRestoredWslLoomdRecord,
  recordWslLoomdUpdateFailure,
  wslLoomdDeferredUpdate,
  wslLoomdDeferralFailure,
  wslLoomdDeployPolicy
} from './wsl-loomd-update-admission'
import { withOwnBuildLaunchEnv } from './wsl-loomd-own-build-launch-env'
import { WSL_NODE_RUNTIME_DOWNLOAD_BUDGET } from '../execution/wsl-node-runtime-download-budget'

/** Until the persisted deployment record (C7) assigns one, the environment is keyed per distro. */
export { defaultWslLoomdEnvironmentId }
const userDataPath = (): string => getAppEnvironment().getPath('userData')

export async function deployAndLaunchWslLoomd(
  distro: string,
  options: WslLoomdDeployOptions = {}
): Promise<WslLoomdLaunch> {
  const name = distro.trim()
  if (!name) {
    throw new Error('A WSL distro name is required')
  }
  const target = wslLoomdHostTarget(name, options)
  const conn = options.createTransport?.(target) ?? createWslLoomdHostTransport({ target })
  try {
    return await launchOverTransport(name, target, conn, options)
  } finally {
    conn.dispose?.()
  }
}

async function launchOverTransport(
  name: string,
  target: WslLoomdHostTarget,
  transport: LoomdHostTransport,
  options: WslLoomdDeployOptions
): Promise<WslLoomdLaunch> {
  const { signal } = options
  let ownBuildVersion: string | null = null
  // Set by the serving probe; readyLaunch reads the pid itself for any other version.
  let probed: { fullVersion: string; pid: number | null } | null = null
  const conn = withOwnBuildLaunchEnv(transport, () => ownBuildVersion)
  // Acquire a holder before launch or WSL can idle-stop loomd's distro.
  const holder = options.holder ?? createWslDistroHolder({ userDataPath: userDataPath() })
  // Read GUID alongside deploy; failure leaves the record without one.
  const distroId = (options.readRegistryId ?? readWslDistroRegistryIdShared)(name).catch(() => null)
  // No starting-distro stage: the Add boots a cold distro and says so before this; holding one never boots it.
  const first = await holdWslDistroWithContext(name, target, conn, holder, options)
  const { connectState, launchIdentity } = first
  let context = first.context
  const hints = wslLoomdConnectStateHints(connectState, context.activationRecord)
  const slot = managedLoomdSlot(context, LOOMD_MANAGED_REMOTE_PORT, signal)
  const recovery = await recoverInterruptedLoomdActivation(slot, connectState ?? undefined)
  if (recovery.outcome === 'pending' || recovery.outcome === 'refused') {
    throw new Error(recovery.reason)
  }
  if (recovery.outcome === 'recovered') {
    context = { ...context, activationRecord: await readLoomdActivationRecord(slot) }
  }
  // Adopt unrecorded loomd before deploy/wake or its instance lock blocks launch.
  const adoption = await adoptUnrecordedWslLoomd(
    slot,
    context.activationRecord,
    undefined,
    hints.instanceLock(context.activationRecord)
  )
  if (adoption.outcome === 'adopted') {
    context = { ...context, activationRecord: adoption.record }
  }
  await refuseUninstalled(name, options, holder, launchIdentity, context)
  options.onStage?.('installing-server')
  const localLoomdDir = await materializeLoomdArtifact(context.serverTarget, {
    signal,
    trustVerificationRecord: true,
    ...(options.templateDir ? { templateDir: options.templateDir } : {})
  })
  const appVersion = getAppEnvironment().getVersion()
  const candidateVersion = readLocalFullVersion(localLoomdDir)
  ownBuildVersion = candidateVersion
  const failureHost = { kind: 'wsl', id: target.id } as const
  const intent = options.intent ?? 'connect'
  const admit = (record: LoomdActivationRecord, admitIntent: LoomdUpdateIntent) =>
    admitWslLoomdLaunch(
      {
        slot,
        record,
        candidateVersion,
        appVersion,
        host: failureHost,
        intent: admitIntent,
        moveRunning: isWslMoveUnderwayOnHost(userDataPath(), name)
      },
      name,
      readyLaunch
    )
  const admitted = await admit(context.activationRecord, intent)
  if ('outcome' in admitted) {
    return admitted
  }
  context = { ...context, activationRecord: admitted }
  const incumbentVersion = context.activationRecord.active
  // Only version changes need incumbent census; same-version connects deploy as no-ops.
  const incumbent: WslLoomdIncumbent | null =
    incumbentVersion && incumbentVersion !== candidateVersion
      ? await (options.readIncumbent ?? readWslLoomdIncumbent)({
          context,
          slot,
          paired: options.pairedOffer ?? null,
          candidateVersion
        })
      : null
  const deployOnce = (extra: Partial<LoomdDeployOptions>) =>
    deployLoomd({
      ...slot,
      conn,
      localLoomdDir,
      target: context.serverTarget,
      ...wslLoomdDeployPolicy(context, appVersion, intent, options.pastLiveTerminals),
      ...(incumbent
        ? {
            census: incumbent.census,
            recountCensus: incumbent.recount,
            releaseIncumbentAdmission: incumbent.releaseAdmission
          }
        : {}),
      appVersion,
      recordedNodeRuntimeProbe: true,
      localWslHost: true,
      nodeRuntimeDownload: WSL_NODE_RUNTIME_DOWNLOAD_BUDGET,
      onInstallLockWait: options.onInstallLockWait,
      ...extra
    }).catch((error: unknown) => {
      if (!signal?.aborted) {
        recordWslLoomdUpdateFailure(failureHost, incumbentVersion, {
          code: 'loomd_update_failed',
          reason: errorMessage(error)
        })
      }
      throw error
    })
  const { deployed, woken } = await deployWslLoomdWithOneFence(
    slot,
    deployOnce,
    hints.deployPreRead(context.activationRecord)
  )
  if (deployed.outcome === 'installed-not-activated') {
    await removeFailedFreshWslLoomdInstall(slot, deployed)
    const failure = wslLoomdDeferralFailure(deployed)
    recordWslLoomdUpdateFailure(failureHost, incumbentVersion, failure)
    const restored =
      incumbentVersion && failure ? await readRestoredWslLoomdRecord(slot, incumbentVersion) : null
    if (restored) {
      // After rollback proof, serve the restored incumbent on this connect too.
      const retried = await admit(restored, 'connect')
      if ('outcome' in retried) {
        return retried
      }
    }
    const deferredUpdate = await wslLoomdDeferredUpdate(slot, deployed, appVersion, {
      version: incumbentVersion,
      census: incumbent?.census
    })
    // Live-terminal deferrals keep the incumbent serving until Update/Force.
    if (
      incumbentVersion &&
      incumbent?.readiness &&
      isWaitingLoomdUpdateDeferral(deployed.code) &&
      // Another client may have activated since census; refuse stale incumbent assumptions.
      (await readLoomdActivationRecord(slot)).active === incumbentVersion
    ) {
      const serving = {
        fullVersion: incumbentVersion,
        readiness: incumbent.readiness
      }
      await pruneSupersededLoomdCandidates(slot, context.serverTarget, deployed.fullVersion)
      return { ...(await readyLaunch(serving)), deferredUpdate }
    }
    return { outcome: 'deferred', distro: name, ...deferredUpdate }
  }
  clearLoomdUpdateFailedThisLaunch(failureHost)
  options.onStage?.('connecting')
  // A holder, not a let: control flow would not see the probe closure set it.
  const launch: { mode: WslLoomdLaunchMode } = { mode: 'unknown' }
  const probe = async () => {
    const answer = await probeWslActiveLoomd(context, localLoomdDir, deployed.fullVersion, signal)
    probed = { fullVersion: deployed.fullVersion, pid: answer.pid }
    launch.mode = answer.launch
    return answer.readiness
  }
  let notWslHost: WslHostDeferredUpdate | null = null
  let readiness: ServeReadiness
  if (deployed.outcome === 'already-active') {
    // A stopped distro ended the active slot with it; the one-fence deploy already woke it.
    await (woken ? null : wakeAlreadyActiveLoomd(slot))
    // Why once more: on a distro still booting, the loomd the wake saw serving can exit before
    // the probe; that is a stopped slot to start, not a failed connect.
    readiness = await probe().catch(async (error: unknown) => {
      if (!(error instanceof LoomdActiveReadinessError) || error.verdict !== 'exited') {
        throw error
      }
      // A `wsl --shutdown` during a no-boot connect must not be undone by this second wake.
      if (options.requireRunning && !(await options.requireRunning())) {
        throw new WslDistroNotRunningError(name)
      }
      await wakeAlreadyActiveLoomd(slot)
      return probe()
    })
    // Started without the WSL host marker (#43632): restart it as one when no terminal or chat runs.
    if (launch.mode === 'other') {
      const relaunch = await relaunchAsWslHost({
        environmentId: target.id,
        context,
        slot,
        fullVersion: deployed.fullVersion,
        paired: options.pairedOffer ?? null,
        moveRunning: isWslMoveUnderwayOnHost(userDataPath(), name),
        readIncumbent: options.readIncumbent,
        reprobe: async () => ({ readiness: await probe(), launch: launch.mode })
      })
      if (!relaunch.ready) {
        return { outcome: 'deferred', distro: name, ...relaunch.deferredUpdate }
      }
      readiness = relaunch.readiness ?? readiness
      notWslHost = relaunch.deferredUpdate
    }
  } else {
    readiness = await probe()
  }
  await pruneWslLoomdVersionsUntilClean(target.id, {
    slot,
    serverTarget: context.serverTarget,
    activeVersion: deployed.fullVersion,
    readiness
  })
  const ready = await readyLaunch({ fullVersion: deployed.fullVersion, readiness })
  return notWslHost ? { ...ready, deferredUpdate: notWslHost } : ready

  async function readyLaunch(serving: {
    fullVersion: string
    readiness: ServeReadiness
  }): Promise<Extract<WslLoomdLaunch, { outcome: 'ready' }>> {
    // The serving probe already read it; an admission that serves an incumbent did not.
    const pid =
      probed?.fullVersion === serving.fullVersion
        ? probed.pid
        : await readWslLoomdPid(context, serving.fullVersion, signal)
    return {
      outcome: 'ready',
      distro: name,
      distroId: await distroId,
      port: loomdBoundPort(serving.readiness) ?? LOOMD_MANAGED_REMOTE_PORT,
      fullVersion: serving.fullVersion,
      pid,
      readiness: serving.readiness,
      ...launchIdentity,
      ...(adoption.outcome === 'adopted'
        ? { adoptedInstance: { version: adoption.version, pid: adoption.pid } }
        : {})
    }
  }
}
