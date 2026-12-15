import type { LoomProfileSummary } from '../../../shared/loom-profiles/loom-profiles'
import { initializeManagedPolicy } from '../managed-policy/managed-policy-state'
import { initializeActiveTeamProfile } from './active-team-capabilities'

export async function initializeTeamCapabilities(
  userDataPath: string,
  profile: LoomProfileSummary
): Promise<void> {
  await initializeManagedPolicy()
  initializeActiveTeamProfile(userDataPath, { ...profile, kind: 'local', cloud: undefined })
}
