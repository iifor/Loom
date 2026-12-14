import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type * as ProfileStoragePaths from '../../loom-profiles/profile-storage-paths'

const paths = vi.hoisted(() => ({ userData: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => paths.userData },
  ipcMain: { handle: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => false }
}))
// The real profile-state initializer runs; only where it writes and the profile index are faked.
vi.mock('../../loom-profiles/profile-storage-paths', async (importActual) => ({
  ...(await importActual<typeof ProfileStoragePaths>()),
  getProfileUserDataPath: () => paths.userData
}))
vi.mock('../../loom-profiles/profile-index-store', () => ({
  createLocalLoomProfile: () => ({ profile: { id: 'created-local' } }),
  getLoomProfileListState: () => ({ activeProfileId: 'current', profiles: [] }),
  setActiveLoomProfile: () => {}
}))
vi.mock('../../loom-profiles/managed-policy/managed-policy-state', () => ({
  isSignInRequiredByManagedPolicy: () => false
}))

import { registerLoomProfileActionHandlers } from './loom-profile-action-handlers'
import { readPersistedState } from '../../persistence/persistence-test-harness'
import { getLoomProfileDataFile } from '../../loom-profiles/profile-storage-paths'

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

function register(creator: Partial<GlobalSettings>): Map<string, Handler> {
  const handlers = new Map<string, Handler>()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers read only getSettings.
  const store = { getSettings: () => creator } as unknown as Store
  const registrar: IpcHandleRegistrar = {
    handle: (channel, handler) => {
      handlers.set(channel, handler)
    }
  }
  registerLoomProfileActionHandlers(store, {}, registrar)
  return handlers
}

function savedAvailability(profileId: string): boolean | undefined {
  return readPersistedState(getLoomProfileDataFile(profileId, paths.userData), profileId).settings
    .workspaceBoardAvailable
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the create handlers ignore the event.
const EVENT = {} as IpcMainInvokeEvent

describe('profiles created over IPC inherit the creator’s Workspace board', () => {
  beforeEach(() => {
    paths.userData = mkdtempSync(join(tmpdir(), 'loom-profile-ipc-board-'))
  })

  afterEach(() => {
    rmSync(paths.userData, { recursive: true, force: true })
  })

  it('keeps the board for profiles an existing person creates', () => {
    const handlers = register({ workspaceBoardAvailable: true })
    handlers.get('loomProfiles:createLocal')!(EVENT)
    expect(savedAvailability('created-local')).toBe(true)
  })

  it('keeps the board when the creator predates the stamp (fail-open)', () => {
    const handlers = register({})
    handlers.get('loomProfiles:createLocal')!(EVENT)
    expect(savedAvailability('created-local')).toBe(true)
  })

  it('leaves profiles a new person creates without the board', () => {
    const handlers = register({ workspaceBoardAvailable: false })
    handlers.get('loomProfiles:createLocal')!(EVENT)
    expect(savedAvailability('created-local')).toBe(false)
  })
})
