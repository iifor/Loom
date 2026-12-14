import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type {
  CreateLocalLoomProfileArgs,
  CreateLocalLoomProfileResult,
  FindLoomProfileProjectsByPathArgs,
  FindLoomProfileProjectsByPathResult,
  LoomProfileAppExit,
  SwitchLoomProfileArgs,
  SwitchLoomProfileResult,
  TransferLoomProfileProjectArgs,
  TransferLoomProfileProjectResult
} from '../../../shared/loom-profiles/loom-profiles'
import {
  createLocalLoomProfile,
  getLoomProfileListState,
  setActiveLoomProfile
} from '../../loom-profiles/profile-index-store'
import { initializeNewLoomProfileState } from '../../loom-profiles/storage/new-profile-state'
import { getProfileUserDataPath } from '../../loom-profiles/profile-storage-paths'
import { transferLoomProfileProject } from '../../loom-profiles/project-transfer/profile-project-transfer'
import { transferActiveProfileProject } from '../../loom-profiles/project-transfer/profile-active-transfer'
import { findLoomProfileProjectsByPath } from '../../loom-profiles/catalog/profile-project-presence'
import {
  flushActiveProfileBeforeFileMutation,
  flushActiveProfileBeforeRelaunch
} from '../../loom-profiles/storage/profile-persistence-deadline'
import { normalizeExecutionHostId } from '../../../shared/execution-host/execution-host'
import { isSignInRequiredByManagedPolicy } from '../../loom-profiles/managed-policy/managed-policy-state'
import { profileIdFromArgs } from './loom-profile-id-arg'
import { scheduleProfileRelaunch } from './loom-profile-relaunch'
import { transferProjectArgsFromUnknown } from './loom-profile-project-transfer-args'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

export type RegisterLoomProfileHandlersOptions = {
  onBeforeRelaunch?: () => void | Promise<void>
  onRelaunchCommitted?: () => void
}

function findProjectsByPathArgsFromUnknown(args: unknown): FindLoomProfileProjectsByPathArgs {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_loom_profile_project_path')
  }
  const candidate: Partial<Record<keyof FindLoomProfileProjectsByPathArgs, unknown>> = args
  const path = typeof candidate.path === 'string' ? candidate.path.trim() : ''
  if (!path) {
    throw new Error('invalid_loom_profile_project_path')
  }
  let executionHostId: FindLoomProfileProjectsByPathArgs['executionHostId'] = null
  if (candidate.executionHostId !== null && candidate.executionHostId !== undefined) {
    if (typeof candidate.executionHostId !== 'string') {
      throw new Error('invalid_loom_profile_project_path')
    }
    executionHostId = normalizeExecutionHostId(candidate.executionHostId)
    if (!executionHostId) {
      throw new Error('invalid_loom_profile_project_path')
    }
  }
  return {
    path,
    connectionId:
      typeof candidate.connectionId === 'string' ? candidate.connectionId.trim() || null : null,
    executionHostId,
    excludeProfileId:
      typeof candidate.excludeProfileId === 'string'
        ? candidate.excludeProfileId.trim() || null
        : null
  }
}

async function runBeforeProfileRelaunch(
  options: RegisterLoomProfileHandlersOptions
): Promise<void> {
  try {
    // The active profile or its writer already changed before this hook.
    options.onRelaunchCommitted?.()
    await options.onBeforeRelaunch?.()
  } catch (error) {
    console.warn(
      '[loom-profiles] Pre-relaunch cleanup failed; continuing profile switch:',
      error instanceof Error ? error.name : typeof error
    )
  }
}

export function registerLoomProfileActionHandlers(
  store: Store,
  options: RegisterLoomProfileHandlersOptions = {},
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'loomProfiles:createLocal',
    (_event, args?: CreateLocalLoomProfileArgs): CreateLocalLoomProfileResult => {
      if (isSignInRequiredByManagedPolicy()) {
        throw new Error('local_profile_disabled_by_managed_policy')
      }
      const result = createLocalLoomProfile(args)
      initializeNewLoomProfileState(
        result.profile.id,
        store.getSettings().telemetry,
        undefined,
        store.getSettings()
      )
      return result
    }
  )

  ipc.handle(
    'loomProfiles:switch',
    async (event, args: SwitchLoomProfileArgs): Promise<SwitchLoomProfileResult> => {
      const profileId = profileIdFromArgs(args)
      const current = getLoomProfileListState()
      if (profileId === current.activeProfileId) {
        return { status: 'already-active' }
      }
      if (isSignInRequiredByManagedPolicy()) {
        const target = current.profiles.find((profile) => profile.id === profileId)
        if (!target || target.kind === 'local' || !target.cloud) {
          throw new Error('local_profile_disabled_by_managed_policy')
        }
      }

      // Flush the source profile before switching the startup index; keep its writer alive through relaunch cleanup.
      await flushActiveProfileBeforeRelaunch(store)
      setActiveLoomProfile(profileId)
      await runBeforeProfileRelaunch(options)

      return {
        status: scheduleProfileRelaunch('profile-switch', event.sender, 'profile-switched')
      }
    }
  )

  ipc.handle(
    'loomProfiles:transferProject',
    async (
      event,
      rawArgs: TransferLoomProfileProjectArgs
    ): Promise<TransferLoomProfileProjectResult> => {
      const args = transferProjectArgsFromUnknown(rawArgs)
      const current = getLoomProfileListState()
      if (args.targetProfileId === current.activeProfileId) {
        throw new Error('active_target_loom_profile_transfer_requires_relaunch')
      }
      if (args.mode === 'move' && args.sourceProfileId === current.activeProfileId) {
        // Finish transfer before relaunch side effects so validation failure cannot strand the app quitting.
        const result = await transferActiveProfileProject(
          args,
          getProfileUserDataPath(),
          store,
          async () => {
            await runBeforeProfileRelaunch(options)
            scheduleProfileRelaunch('profile-transfer', event.sender)
          }
        )
        if (result.status === 'transferred') {
          await runBeforeProfileRelaunch(options)
          let appExit: LoomProfileAppExit
          try {
            setActiveLoomProfile(args.targetProfileId)
          } finally {
            // The source has already changed and its writer cannot resume.
            appExit = scheduleProfileRelaunch('profile-transfer', event.sender, 'project-moved')
          }
          return { ...result, appExit }
        }
        return result
      }
      if (args.sourceProfileId !== current.activeProfileId) {
        await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
        return transferLoomProfileProject(args, getProfileUserDataPath())
      }
      const maintenance = await flushActiveProfileBeforeFileMutation(store)
      try {
        return transferLoomProfileProject(args, getProfileUserDataPath())
      } finally {
        await maintenance.resume()
      }
    }
  )

  ipc.handle(
    'loomProfiles:findProjectProfiles',
    (_event, rawArgs: FindLoomProfileProjectsByPathArgs): FindLoomProfileProjectsByPathResult =>
      findLoomProfileProjectsByPath(
        findProjectsByPathArgsFromUnknown(rawArgs),
        getProfileUserDataPath()
      )
  )
}
