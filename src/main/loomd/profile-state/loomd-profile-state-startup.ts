import { createProfileStateStoreForStartup } from '../../persistence/profile-state/startup/profile-state-startup-authority'
import type { ProfileStateStoreFactoryResult } from '../../persistence/profile-state/startup/profile-state-store-factory'
import { ensureActiveLoomProfile } from '../../loom-profiles/profile-index-store'
import { initializeTeamCapabilities } from '../../loom-profiles/cloud-auth/initialize-team-capabilities'
import { initLoomProfilePaths } from '../../loom-profiles/profile-storage-paths'
import { initLoomdHeldFenceTokenFile } from '../../managed-server/activation/loomd-held-fence-tokens'
import { emitLoomdProfileStateAuthoritySelected } from './loomd-profile-state-telemetry'
import { recordLoomdServedProfile } from '../loomd-served-profile'

type LoomdProfileStateStartup = {
  store: ProfileStateStoreFactoryResult['store']
  authority: {
    backend: ProfileStateStoreFactoryResult['backend']
    classification: ProfileStateStoreFactoryResult['classification']
    authority_mode: 'sqlite-established'
    runtime: 'loomd'
    migrated: boolean
  }
}

export async function createLoomdProfileStateStartup(
  userDataPath: string
): Promise<LoomdProfileStateStartup> {
  initLoomProfilePaths()
  const profile = ensureActiveLoomProfile(userDataPath)
  await initializeTeamCapabilities(userDataPath, profile.profile)
  // Real persistence avoids falsely empty RPCs; headless authority keeps automations owned by this host.
  const result = await createProfileStateStoreForStartup({
    userDataPath,
    dataFile: profile.dataFile,
    databaseFile: profile.stateDatabaseFile,
    profileId: profile.profile.id,
    runtime: 'loomd',
    storageAuthority: 'runtime'
  })
  const authority = {
    backend: result.backend,
    classification: result.classification,
    authority_mode: 'sqlite-established' as const,
    runtime: 'loomd' as const,
    migrated: result.migrated
  }
  try {
    initLoomdHeldFenceTokenFile(profile.dataFile)
    emitLoomdProfileStateAuthoritySelected(authority)
    recordLoomdServedProfile(profile.profile.id)
    return { store: result.store, authority }
  } catch (error) {
    try {
      await result.store.freezeWritesAsync()
    } catch (closeError) {
      console.error(
        '[persistence] Failed to close profile persistence after startup failure:',
        closeError
      )
    }
    throw error
  }
}
