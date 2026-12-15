import { expect, it } from 'vitest'
import { createDefaultLocalLoomProfile } from '../../../shared/loom-profiles/loom-profiles'
import {
  isLoomCloudTeamFeatureBlocked,
  LOOM_CLOUD_TEAM_POLICY_FLAGS as flags
} from '../../../shared/loom-profiles/loom-cloud-team-policy'
import {
  initializeActiveTeamProfile,
  isActiveCloudFlagOn,
  isTeamFeatureBlocked,
  observeActiveTeamProfile
} from './active-team-capabilities'

it('keeps membership policy on the personal account without carrying it across account identities', () => {
  const cloud = {
    userId: 'user_a',
    cloudProfileId: 'cloud_a',
    email: 'a@example.test',
    linkedAt: 1
  }
  const profile = { ...createDefaultLocalLoomProfile(1), cloud }
  const capabilities = {
    flags: { team_settings: true, 'relay.use': false },
    teamPolicy: { orgIds: ['org_a'] },
    refreshedAt: 1
  }
  const finish = initializeActiveTeamProfile('/loom', {
    ...profile,
    cloud: { ...cloud, activeOrgId: 'org_a' }
  })
  finish({
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: 2,
    identity: cloud,
    capabilities
  })

  observeActiveTeamProfile('/loom', profile)
  expect(isTeamFeatureBlocked(flags.mobileRelay)).toBe(true)
  expect(
    isLoomCloudTeamFeatureBlocked(
      {
        activeProfileId: profile.id,
        configured: true,
        state: 'connected',
        persistence: 'encrypted',
        cloud,
        capabilities
      },
      flags.mobileRelay
    )
  ).toBe(true)

  observeActiveTeamProfile('/loom', { ...profile, cloud: { ...cloud, userId: 'user_b' } })
  expect(isTeamFeatureBlocked(flags.mobileRelay)).toBe(false)
})

it('reads an account flag as off when the session has no flags', () => {
  const cloud = {
    userId: 'user_f',
    cloudProfileId: 'cloud_f',
    email: 'f@example.test',
    linkedAt: 1
  }
  const profile = { ...createDefaultLocalLoomProfile(1), cloud }
  initializeActiveTeamProfile(
    '/loom-flags',
    profile
  )({
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: 2,
    identity: cloud,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a stored session missing its flags, which the type rules out
    capabilities: { refreshedAt: 1 } as never
  })
  expect(isActiveCloudFlagOn('relay.oneLink')).toBe(false)
})
