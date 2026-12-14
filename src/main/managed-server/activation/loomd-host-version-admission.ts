/** Reject activation over state a newer host build may already have migrated. */
import { compareAppVersions } from '../../../shared/app-lifecycle/identity/app-version'
import type { LoomdActivationRecord } from './loomd-activation-record'

export type LoomdHostVersionRefusal = 'host-newer'

export function refuseLoomdHostDowngrade(
  record: LoomdActivationRecord,
  candidateVersion: string,
  appVersion: string
): LoomdHostVersionRefusal | null {
  // Restarting the stopped build cannot downgrade state.
  if (record.active === null && record.previous === candidateVersion) {
    return null
  }
  // Older Stop records omit app version; refuse only proven newer hosts or they would be stranded.
  if (!record.activeAppVersion) {
    return null
  }
  return compareAppVersions(record.activeAppVersion, appVersion) > 0 ? 'host-newer' : null
}
