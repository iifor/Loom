import { useAppStore } from '@/store'
import {
  isLoomCloudTeamFeatureBlocked,
  type LoomCloudTeamFeatureFlag
} from '../../../shared/loom-profiles/loom-cloud-team-policy'

export function useLoomTeamFeatureBlocked(flag: LoomCloudTeamFeatureFlag): boolean {
  return useAppStore((state) => isLoomCloudTeamFeatureBlocked(state.loomProfileAuthStatus, flag))
}
