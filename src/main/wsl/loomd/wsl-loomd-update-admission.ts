/** Reuse SSH update admission: keep newer, rolled-back or launch-rejected incumbents serving; fenced activation replans before committing. */
import {
  LOOMD_HOST_NEWER_DEFERRAL_CODE,
  LOOMD_UPDATE_WSL_MOVE_RUNNING_CODE,
  type WslHostDeferredUpdate,
  type WslHostPastLiveTerminals
} from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import { refuseLoomdHostDowngrade } from '../../managed-server/activation/loomd-host-version-admission'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { LoomdActivationRecord } from '../../managed-server/activation/loomd-activation-record'
import { readLoomdActivationRecord } from '../../managed-server/activation/loomd-activation-record-store'
import { readLoomdActivationTransaction } from '../../managed-server/activation/loomd-activation-transaction-store'
import { isWaitingLoomdUpdateDeferral } from '../../managed-server/lifecycle/loomd-managed-auto-update'
import {
  managedLoomdUpdateForce,
  loomdUpdateSkipRefusal,
  planLoomdUpdateForIntent,
  type ManagedLoomdAutoUpdatePlan,
  type LoomdUpdateIntent
} from '../../managed-server/lifecycle/loomd-managed-update-decision'
import {
  loomdUpdateFailureThisLaunch,
  recordLoomdUpdateFailedThisLaunch,
  type LoomdUpdateFailure,
  type LoomdUpdateFailureHost
} from '../../managed-server/lifecycle/loomd-managed-update-failure-memory'
import { LOOMD_ACTIVATION_POLICY_REFUSED_CODE } from '../../managed-server/activation/loomd-installed-activation'
import {
  loomdSlotDir,
  slotProvenStopped,
  type LoomdSlotOptions
} from '../../managed-server/activation/loomd-recovery-slot'
import { adoptRunningLoomdVersion } from '../../managed-server/activation/loomd-running-version-adoption'
import type { WslLoomdLaunch } from './wsl-loomd-launch-contract'
import type { LoomdUpdateForce } from '../../managed-server/activation/loomd-update-plan'
import {
  isForceableLoomdDeferral,
  managedLoomdDeployPolicy
} from '../../managed-server/lifecycle/loomd-managed-runtime-context'
import type { LoomdTerminalCensus } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'

type WslLoomdReadyLaunch = Extract<WslLoomdLaunch, { outcome: 'ready' }>

export type WslLoomdUpdateAdmission =
  | {
      action: 'serve'
      version: string
      readiness: ServeReadiness
      deferredUpdate: WslHostDeferredUpdate | null
    }
  /** Another run holds the host fence; a later connect adopts or deploys. */
  | { action: 'defer'; deferredUpdate: WslHostDeferredUpdate }
  /** Deploy this app's build on this record. */
  | { action: 'deploy'; record: LoomdActivationRecord }

export async function admitWslLoomdUpdate(args: {
  slot: LoomdSlotOptions
  record: LoomdActivationRecord
  candidateVersion: string
  appVersion: string
  host: LoomdUpdateFailureHost
  intent: LoomdUpdateIntent
  /** A project move to this distro runs here: a redeploy would cut it off, even when forced. */
  moveRunning?: boolean
}): Promise<WslLoomdUpdateAdmission> {
  const { record, candidateVersion, appVersion } = args
  const incumbent = record.active
  if (!incumbent) {
    return { action: 'deploy', record }
  }
  const failure = loomdUpdateFailureThisLaunch(args.host)
  const plan = planLoomdUpdateForIntent(args.intent, {
    record,
    candidateVersion,
    appVersion,
    failedBefore: failure !== null
  })
  const heldForMove = args.moveRunning === true && plan.action === 'update'
  if (!heldForMove && (plan.action !== 'skip' || plan.reason === 'current')) {
    return { action: 'deploy', record }
  }
  const adopted = await adoptRunningLoomdVersion(args.slot, record, candidateVersion).catch(
    async (error: unknown) => {
      // An incumbent proven dead and unable to start has nothing to keep serving; deploy re-plans (#52171).
      const dir = (version: string): string => loomdSlotDir(args.slot, version)
      const stopped = await slotProvenStopped(args.slot, dir(incumbent), [
        dir(candidateVersion)
      ]).catch(() => false)
      if (!stopped) {
        throw error
      }
      return null
    }
  )
  if (!adopted) {
    // Nothing active any more: deploy on the record the wake read; its fenced admission re-plans.
    return { action: 'deploy', record: await readLoomdActivationRecord(args.slot) }
  }
  if ('outcome' in adopted) {
    const { candidateVersion: version, code, reason, forceable } = adopted
    return {
      action: 'defer',
      deferredUpdate: { candidateVersion: version, code, reason, forceable: forceable === true }
    }
  }
  return {
    action: 'serve',
    version: adopted.version,
    readiness: adopted.readiness,
    deferredUpdate:
      adopted.version === candidateVersion
        ? null
        : heldForMove
          ? {
              candidateVersion,
              code: LOOMD_UPDATE_WSL_MOVE_RUNNING_CODE,
              reason:
                'A project is moving to this WSL host; its server updates once the move finishes.',
              forceable: false
            }
          : skippedUpdateHint(plan, failure, record, candidateVersion, appVersion)
  }
}

/** The launch an admission ends in, or the record to deploy on. */
export async function admitWslLoomdLaunch(
  args: Parameters<typeof admitWslLoomdUpdate>[0],
  distro: string,
  readyLaunch: (serving: {
    fullVersion: string
    readiness: ServeReadiness
  }) => Promise<WslLoomdReadyLaunch>
): Promise<WslLoomdLaunch | LoomdActivationRecord> {
  const admission = await admitWslLoomdUpdate(args)
  if (admission.action === 'deploy') {
    return admission.record
  }
  if (admission.action === 'defer') {
    return { outcome: 'deferred', distro, ...admission.deferredUpdate }
  }
  const ready = await readyLaunch({
    fullVersion: admission.version,
    readiness: admission.readiness
  })
  return admission.deferredUpdate ? { ...ready, deferredUpdate: admission.deferredUpdate } : ready
}

/** Offer Update/Force for retriable host deferrals; newer hosts get no hint because Update cannot change that refusal. */
function skippedUpdateHint(
  plan: ManagedLoomdAutoUpdatePlan,
  failure: LoomdUpdateFailure | null,
  record: LoomdActivationRecord,
  candidateVersion: string,
  appVersion: string
): WslHostDeferredUpdate | null {
  if (plan.action !== 'skip') {
    return null
  }
  if (plan.reason === 'failed-before' && failure) {
    return { candidateVersion, ...failure, forceable: true }
  }
  const refusal =
    plan.reason === 'rolled-back'
      ? loomdUpdateSkipRefusal(plan, record, candidateVersion, appVersion)
      : null
  return refusal
    ? {
        candidateVersion,
        code: LOOMD_ACTIVATION_POLICY_REFUSED_CODE,
        reason: refusal,
        forceable: true
      }
    : null
}

/** Do not retry rejected/thrown incumbent updates this launch, matching SSH. Waits/policy refusals never attempted activation and record no failure. */
export function recordWslLoomdUpdateFailure(
  host: LoomdUpdateFailureHost,
  incumbentVersion: string | null,
  failure: LoomdUpdateFailure | null
): void {
  if (incumbentVersion && failure) {
    recordLoomdUpdateFailedThisLaunch(host, failure)
  }
}

export function wslLoomdDeferralFailure(deployed: {
  code: string
  reason: string
}): LoomdUpdateFailure | null {
  return isWaitingLoomdUpdateDeferral(deployed.code) ||
    deployed.code === LOOMD_ACTIVATION_POLICY_REFUSED_CODE
    ? null
    : { code: deployed.code, reason: deployed.reason }
}

/** A policy refusal over a host a newer Loom runs gets its own code: an Update cannot pass it. */
export async function wslLoomdDeferralCode(
  slot: LoomdSlotOptions,
  deployed: { code: string; fullVersion: string },
  appVersion: string
): Promise<string> {
  if (deployed.code !== LOOMD_ACTIVATION_POLICY_REFUSED_CODE) {
    return deployed.code
  }
  const record = await readLoomdActivationRecord(slot).catch(() => null)
  return record && refuseLoomdHostDowngrade(record, deployed.fullVersion, appVersion)
    ? LOOMD_HOST_NEWER_DEFERRAL_CODE
    : deployed.code
}

/** The record only once the incumbent is back and no journal awaits recovery; else null. */
export async function readRestoredWslLoomdRecord(
  slot: LoomdSlotOptions,
  incumbent: string
): Promise<LoomdActivationRecord | null> {
  // Unreadable transaction state proves no restoration; preserve the rejection.
  if (await readLoomdActivationTransaction(slot).catch(() => true)) {
    return null
  }
  const record = await readLoomdActivationRecord(slot).catch(() => null)
  return record?.active === incumbent ? record : null
}

/**
 * Passing live terminals stays an Update (its admission keeps refusing a newer Loom's host) and
 * passes only a counted census; only a confirmed Update anyway passes an uncounted one, and plain
 * Force defers that back to the confirm.
 */
export function wslLoomdDeployForce(
  intent: LoomdUpdateIntent,
  pastLiveTerminals: WslHostPastLiveTerminals | undefined
): LoomdUpdateForce | undefined {
  if (pastLiveTerminals) {
    return managedLoomdUpdateForce({ pastLiveTerminals })
  }
  return intent === 'force' ? 'live-terminals' : undefined
}

/** SSH's deploy policy for this intent, with the force passing live terminals implies. */
export function wslLoomdDeployPolicy(
  ...[context, appVersion, intent, pastLiveTerminals]: Parameters<typeof managedLoomdDeployPolicy>
): ReturnType<typeof managedLoomdDeployPolicy> & { force: LoomdUpdateForce | undefined } {
  return {
    ...managedLoomdDeployPolicy(context, appVersion, intent, pastLiveTerminals),
    force: wslLoomdDeployForce(intent, pastLiveTerminals)
  }
}

/** A deferred deploy as the host row shows it, with whether its census counted no chats. */
export async function wslLoomdDeferredUpdate(
  slot: LoomdSlotOptions,
  deployed: { code: string; reason: string; fullVersion: string; forceable?: true },
  appVersion: string,
  incumbent: { version: string | null; census: LoomdTerminalCensus | undefined }
): Promise<WslHostDeferredUpdate> {
  return {
    candidateVersion: deployed.fullVersion,
    code: await wslLoomdDeferralCode(slot, deployed, appVersion),
    reason: deployed.reason,
    incumbentVersion: incumbent.version,
    forceable:
      isForceableLoomdDeferral(deployed) || deployed.code === LOOMD_ACTIVATION_POLICY_REFUSED_CODE,
    // Only a counted zero lets passing live terminals proceed; older servers report no chat count.
    ...(incumbent.census?.chatSessions === 0 ? { countedNoChats: true as const } : {}),
    ...(incumbent.census?.incumbentStopped ? { incumbentStopped: true as const } : {})
  }
}
