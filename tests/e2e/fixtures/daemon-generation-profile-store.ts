import path from 'node:path'
import { installLoomdHostAdapters } from '../../../src/main/loomd/host-runtime/loomd-host-adapters'
import type { Store } from '../../../src/main/persistence/loading-store/store'
import { createProfileStateStore } from '../../../src/main/persistence/profile-state/startup/profile-state-store-factory'

export function createDaemonGenerationProfileStore(directory: string): Store {
  installLoomdHostAdapters()
  // The bundled fixture has no profile writer worker; use the synchronous SQLite authority.
  return createProfileStateStore({
    dataFile: path.join(directory, 'loom-data.json'),
    databaseFile: path.join(directory, 'profile-state.sqlite'),
    profileId: 'legacy-close-fixture'
  }).store
}
