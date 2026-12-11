import type { OrcaProfileSummary } from '../../../shared/orca-profiles/orca-profiles'
import { retireOrcaCloudSignIn } from './profile-cloud-auth-config'
import { initializeManagedPolicy } from '../managed-policy/managed-policy-state'
import { initializeActiveTeamProfile } from './active-team-capabilities'

export async function initializeTeamCapabilities(
  userDataPath: string,
  profile: OrcaProfileSummary
): Promise<void> {
  retireOrcaCloudSignIn()
  await initializeManagedPolicy()
  initializeActiveTeamProfile(userDataPath, { ...profile, kind: 'local', cloud: undefined })
}
