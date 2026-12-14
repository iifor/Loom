import {
  compareAppVersions,
  isValidAppVersion
} from '../../../shared/app-lifecycle/identity/app-version'
import type { LoomdManagedPastLiveTerminals } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import type { LoomdActivationRecord } from '../activation/loomd-activation-record'
import type { LoomdUpdateForce } from '../activation/loomd-update-plan'
import {
  refuseLoomdHostDowngrade,
  type LoomdHostVersionRefusal
} from '../activation/loomd-host-version-admission'

export type ManagedLoomdAutoUpdateSkip =
  | 'current'
  | 'no-template'
  | 'rolled-back'
  | 'failed-before'
  | 'migrating'
  | LoomdHostVersionRefusal

/** Connect honors all skips; Update retries local failures/rollbacks; Force also lifts version skips. */
export type LoomdUpdateIntent = 'connect' | 'update' | 'force'

export type ManagedLoomdAutoUpdatePlan =
  | { action: 'update' }
  | { action: 'skip'; reason: ManagedLoomdAutoUpdateSkip }

export function planManagedLoomdAutoUpdate(input: {
  record: LoomdActivationRecord
  candidateVersion: string | null
  appVersion: string
  failedBefore: boolean
}): ManagedLoomdAutoUpdatePlan {
  const { record, candidateVersion } = input
  if (!candidateVersion) {
    return { action: 'skip', reason: 'no-template' }
  }
  if (record.active === candidateVersion) {
    return { action: 'skip', reason: 'current' }
  }
  if (record.rolledBackFrom === candidateVersion) {
    return { action: 'skip', reason: 'rolled-back' }
  }
  const refusal = refuseLoomdHostDowngrade(record, candidateVersion, input.appVersion)
  if (refusal) {
    return { action: 'skip', reason: refusal }
  }
  // A stopped host has no serving fallback; retry even after a prior failed attempt.
  if (record.active === null && record.previous !== null) {
    return { action: 'update' }
  }
  return input.failedBefore ? { action: 'skip', reason: 'failed-before' } : { action: 'update' }
}

export function planLoomdUpdateForIntent(
  intent: LoomdUpdateIntent,
  input: Parameters<typeof planManagedLoomdAutoUpdate>[0]
): ManagedLoomdAutoUpdatePlan {
  if (intent === 'force') {
    return { action: 'update' }
  }
  if (intent === 'connect') {
    return planManagedLoomdAutoUpdate(input)
  }
  const { rolledBackFrom: _retried, ...record } = input.record
  return planManagedLoomdAutoUpdate({ ...input, record, failedBefore: false })
}

/** Full force over an uncounted census ends terminals loomd runs itself, so it needs a confirmation, never a bare force. */
export function managedLoomdUpdateForce(input: {
  force?: boolean
  pastLiveTerminals?: LoomdManagedPastLiveTerminals
  /** The caller confirmed terminals loomd runs itself end, as CLI `--force --yes` does. */
  endInProcessTerminals?: boolean
}): LoomdUpdateForce | undefined {
  if (input.pastLiveTerminals) {
    return input.pastLiveTerminals.uncounted ? true : 'live-terminals'
  }
  if (!input.force) {
    return input.force
  }
  return input.endInProcessTerminals === true ? true : 'live-terminals'
}

export function admitLoomdRecordForIntent(
  intent: LoomdUpdateIntent,
  appVersion: string
): (record: LoomdActivationRecord, candidateVersion: string) => string | null {
  return (record, candidateVersion) =>
    loomdUpdateSkipRefusal(
      planLoomdUpdateForIntent(intent, {
        record,
        candidateVersion,
        appVersion,
        failedBefore: false
      }),
      record,
      candidateVersion,
      appVersion
    )
}

export function loomdUpdateSkipRefusal(
  plan: ManagedLoomdAutoUpdatePlan,
  record: LoomdActivationRecord,
  candidateVersion: string,
  appVersion: string
): string | null {
  if (plan.action !== 'skip' || plan.reason === 'current') {
    return null
  }
  return plan.reason === 'rolled-back'
    ? `This host's server rolled back from ${candidateVersion}, so a connect does not activate ` +
        'it again; choose Update or Force to retry it.'
    : `Loom ${record.activeAppVersion} last ran this host's server, newer than this ` +
        `Loom (${appVersion}). Update Loom to start it.`
}

/** Content hashes cannot order updates: compare Loom versions, or for legacy hosts offer only this desktop's previously deferred build. */
export function availableManagedLoomdUpdate(input: {
  record: LoomdActivationRecord
  candidateVersion: string | null
  appVersion: string
  /** The build this desktop's last Update or connect deferred on this host. */
  deferredCandidateVersion: string | null
}): string | null {
  const { record, candidateVersion, appVersion } = input
  const hostAppVersion = record.activeAppVersion
  if (!candidateVersion || record.active === null || !isValidAppVersion(appVersion)) {
    return null
  }
  const ordered = hostAppVersion
    ? isValidAppVersion(hostAppVersion) && compareAppVersions(appVersion, hostAppVersion) >= 0
    : input.deferredCandidateVersion === candidateVersion
  if (!ordered) {
    return null
  }
  // Connect rules: a build the user rolled back from is not advertised again.
  const plan = planManagedLoomdAutoUpdate({
    record,
    candidateVersion,
    appVersion,
    failedBefore: false
  })
  return plan.action === 'update' ? candidateVersion : null
}

/** Update anyway was confirmed over one incumbent build; a build activated since then voids it. */
export function admitConfirmedIncumbent(
  admit: (record: LoomdActivationRecord, candidateVersion: string) => string | null,
  incumbentVersion: string | null
): (record: LoomdActivationRecord, candidateVersion: string) => string | null {
  return (record, candidateVersion) =>
    record.active !== incumbentVersion
      ? "This host's server changed since the update was confirmed. Review it and update again."
      : admit(record, candidateVersion)
}
