import { LOOM_CLOUD_TEAM_POLICY_FLAGS } from '../../shared/loom-profiles/loom-cloud-team-policy'
import { isTeamFeatureBlocked } from '../loom-profiles/cloud-auth/active-team-capabilities'

export function isKeepAwakeBlockedByTeam(): boolean {
  return isTeamFeatureBlocked(LOOM_CLOUD_TEAM_POLICY_FLAGS.keepAwake)
}
