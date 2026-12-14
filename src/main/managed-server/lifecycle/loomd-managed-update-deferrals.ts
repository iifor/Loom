import type { LoomdManagedDeferral } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import type { LoomdActivationRecord } from '../activation/loomd-activation-record'

type RecordedDeferral = LoomdManagedDeferral & { deferredAt: string }

/** Which activation a host is on: a version alone repeats when a host moves away and back. */
export type LoomdIncumbent = Pick<LoomdActivationRecord, 'active' | 'activatedAt'>

type StoredDeferral = RecordedDeferral & {
  /** The host's activation when the deferral was recorded. */
  incumbentAtDeferral: LoomdIncumbent
}

const deferrals = new Map<string, StoredDeferral>()

export function recordManagedLoomdUpdateDeferral(
  environmentId: string,
  deferral: LoomdManagedDeferral,
  incumbent: LoomdIncumbent,
  now = new Date()
): void {
  deferrals.set(environmentId, {
    ...deferral,
    deferredAt: now.toISOString(),
    incumbentAtDeferral: { active: incumbent.active, activatedAt: incumbent.activatedAt }
  })
}

export function clearManagedLoomdUpdateDeferral(environmentId: string): void {
  deferrals.delete(environmentId)
}

/** Forget a deferral once the host's activation moves, since it described a host state that is gone
 *  (builds of one release differ only by an unorderable content hash, #38400), or once its candidate
 *  is the build the host runs, since nothing is left to update. */
export function currentManagedLoomdUpdateDeferral(
  environmentId: string,
  incumbent: LoomdIncumbent
): RecordedDeferral | null {
  const stored = deferrals.get(environmentId)
  if (!stored) {
    return null
  }
  const { incumbentAtDeferral, ...deferral } = stored
  if (
    incumbent.active === deferral.candidateVersion ||
    incumbentAtDeferral.active !== incumbent.active ||
    incumbentAtDeferral.activatedAt !== incumbent.activatedAt
  ) {
    clearManagedLoomdUpdateDeferral(environmentId)
    return null
  }
  return deferral
}
