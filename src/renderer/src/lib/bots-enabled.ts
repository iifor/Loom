// Whether bots are on: the user's setting, unless their Loom Cloud team blocks them. Kept apart from the bot
// catalog so workspace activation and the app rail can read it without importing the catalog (which imports them).
import type { AppState } from '@/store/types'
import {
  isLoomCloudTeamFeatureBlocked,
  LOOM_CLOUD_TEAM_POLICY_FLAGS
} from '../../../shared/loom-profiles/loom-cloud-team-policy'

export function selectBotsEnabled(
  state: Pick<AppState, 'settings' | 'loomProfileAuthStatus'>
): boolean {
  return (
    state.settings?.botsEnabled !== false &&
    !isLoomCloudTeamFeatureBlocked(state.loomProfileAuthStatus, LOOM_CLOUD_TEAM_POLICY_FLAGS.bots)
  )
}
