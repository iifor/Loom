import { writeLoomdActivationRecord } from '../activation/loomd-activation-record-store'
import type { LoomdActivationRecoveryResult } from '../activation/loomd-activation-recovery'
import type { LoomdDecommissionRecoveryPlan } from './loomd-decommission-transaction'
import { recoverFencedLoomdStop, settleLoomdDecommissionStop } from './loomd-decommission-stop'
import {
  loomdLivenessProbeCommand,
  loomdLivenessProvenExited,
  parseLoomdLiveness
} from '../install/loomd-remote-launch'
import { execLoomdRemote } from '../install/loomd-remote-runtime-control'
import {
  ensureLoomdSlotServing,
  loomdSlotDir,
  resolveLoomdSlotIdentity,
  type LoomdSlotOptions
} from '../activation/loomd-recovery-slot'

/** Only proven exit clears an interrupted decommission journal. */
export async function reconcileLoomdDecommission(
  options: LoomdSlotOptions,
  plan: LoomdDecommissionRecoveryPlan
): Promise<LoomdActivationRecoveryResult> {
  if (plan.action === 'keep-serving') {
    const identity = await resolveLoomdSlotIdentity(options, plan.version)
    return {
      outcome: 'recovered',
      resolution: 'restored-incumbent',
      activeVersion: plan.version,
      readiness: await ensureLoomdSlotServing(options, identity)
    }
  }
  if (plan.action === 'resume-stop') {
    const settlement = await (plan.request.schemaVersion === 2
      ? recoverFencedLoomdStop(options, plan.request)
      : settleLoomdDecommissionStop(options, plan.request))
    if (settlement.state === 'unsettled') {
      return {
        outcome: 'refused',
        verdict: settlement.verdict,
        code: 'loomd_recovery_decommission_unsettled',
        reason: settlement.reason
      }
    }
    if (settlement.state === 'withdrawn') {
      return reconcileLoomdDecommission(options, {
        action: 'keep-serving',
        version: plan.request.version
      })
    }
    return reconcileLoomdDecommission(options, {
      action: 'confirm-decommissioned',
      version: plan.request.version,
      record: plan.record
    })
  }
  // Live or unanswered slots retain the fence; only proven exit permits commit.
  const liveness = parseLoomdLiveness(
    await execLoomdRemote(
      options,
      loomdLivenessProbeCommand(options.host, loomdSlotDir(options, plan.version))
    )
  )
  if (!loomdLivenessProvenExited(liveness)) {
    return {
      outcome: 'refused',
      verdict: liveness === 'LIVE' ? 'live' : 'unverifiable',
      code: 'loomd_recovery_decommissioned_slot_not_exited',
      reason: `loomd ${plan.version} is recorded as stopped but is ${liveness.toLowerCase()}.`
    }
  }
  if (plan.record) {
    await writeLoomdActivationRecord(options, plan.record)
  }
  return { outcome: 'recovered', resolution: 'committed', activeVersion: null, readiness: null }
}
