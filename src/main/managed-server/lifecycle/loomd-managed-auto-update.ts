import {
  planManagedLoomdAutoUpdate,
  type ManagedLoomdAutoUpdateSkip
} from './loomd-managed-update-decision'
import { LoomdCrashLoopError } from './loomd-managed-crash-loop'
import { materializeLoomdArtifact } from '../../loomd/artifact-slots/loomd-artifact-materializer'
import {
  LoomdArtifactsUnavailableError,
  LoomdHostUnsupportedError
} from '../../loomd/diagnostics/loomd-host-unavailable'
import { findIncompleteManagedLoomdMigration } from './loomd-managed-migration-status'
import { LOOMD_ACTIVATION_FENCE_BUSY_CODE } from '../activation/loomd-activation-fence-hold'
import { resolveLinkedLoomdContext } from './loomd-managed-runtime-context'
import { runManagedLoomdUpdate } from './loomd-runtime-maintenance'
import { withManagedLoomdLifecycle } from './loomd-managed-lifecycle'
import type { LoomdUpdateDeferCode } from '../activation/loomd-update-plan'
import { readLocalFullVersion } from '../install/remote-versioned-install'

export type ManagedLoomdAutoUpdateOutcome =
  | { outcome: 'skipped'; reason: ManagedLoomdAutoUpdateSkip }
  | { outcome: 'updated'; activeVersion: string }
  | { outcome: 'deferred'; code: string; reason: string }
  /** Candidate rejection or update failure; consult host state before assuming the incumbent serves. */
  | { outcome: 'failed'; reason: string }

const WAITING_CODES: ReadonlySet<string> = new Set<
  LoomdUpdateDeferCode | typeof LOOMD_ACTIVATION_FENCE_BUSY_CODE
>([
  LOOMD_ACTIVATION_FENCE_BUSY_CODE,
  'loomd_update_terminals_running',
  'loomd_update_terminal_census_unavailable',
  'loomd_update_strands_live_terminals',
  'loomd_update_daemon_protocol_unverifiable',
  'loomd_update_ends_in_process_terminals',
  'loomd_update_chats_running',
  'loomd_update_chats_uncounted'
])

/** Temporary deferrals retry on later connects; interrupted activations require recovery. */
export function isWaitingLoomdUpdateDeferral(code: string): boolean {
  return WAITING_CODES.has(code)
}

export async function autoUpdateManagedLoomdEnvironment(
  userDataPath: string,
  args: {
    environmentId: string
    appVersion: string
    /** Read under the lifecycle lock to observe prior overlapping attempts. */
    failedBefore: () => boolean
    onUpdating: () => void
  }
): Promise<ManagedLoomdAutoUpdateOutcome> {
  return await withManagedLoomdLifecycle(userDataPath, args.environmentId, async (managed) => {
    // Restarting during migration would race cutover staging.
    if (findIncompleteManagedLoomdMigration(userDataPath, managed.environment.id)) {
      return { outcome: 'skipped', reason: 'migrating' }
    }
    const context = await resolveLinkedLoomdContext(managed.environment, managed.deployment)
    const candidateVersion = await bundledManagedLoomdVersion(context.serverTarget)
    const plan = planManagedLoomdAutoUpdate({
      record: context.activationRecord,
      candidateVersion,
      appVersion: args.appVersion,
      failedBefore: args.failedBefore()
    })
    if (plan.action === 'skip') {
      return { outcome: 'skipped', reason: plan.reason }
    }
    args.onUpdating()
    let lockedSkip: ManagedLoomdAutoUpdateSkip | null = null
    try {
      const result = await runManagedLoomdUpdate(userDataPath, managed, context, {
        // Another desktop may activate or stop a newer build during upload; recheck under the fence.
        admitRecord: (record) => {
          const locked = planManagedLoomdAutoUpdate({
            record,
            candidateVersion,
            appVersion: args.appVersion,
            failedBefore: false
          })
          if (locked.action === 'update') {
            return null
          }
          lockedSkip = locked.reason
          return `Auto-update skipped under the host fence: ${locked.reason}.`
        }
      })
      if (lockedSkip) {
        return { outcome: 'skipped', reason: lockedSkip }
      }
      if (result.outcome !== 'deferred') {
        return { outcome: 'updated', activeVersion: result.activeVersion }
      }
      return isWaitingLoomdUpdateDeferral(result.code)
        ? { outcome: 'deferred', code: result.code, reason: result.reason }
        : { outcome: 'failed', reason: result.reason }
    } catch (error) {
      // The host already runs this build; the brake's reason shows on its server status instead.
      if (error instanceof LoomdCrashLoopError) {
        return { outcome: 'skipped', reason: 'current' }
      }
      return { outcome: 'failed', reason: error instanceof Error ? error.message : String(error) }
    }
  })
}

type LoomdTarget = Parameters<typeof materializeLoomdArtifact>[0]

// Packaged templates cannot change during this session; avoid repeated hashing.
const bundledVersions = new Map<LoomdTarget, Promise<string | null>>()

/** This build's loomd version for `target`; null when the build bundles none for it. */
export function bundledManagedLoomdVersion(target: LoomdTarget): Promise<string | null> {
  let version = bundledVersions.get(target)
  if (!version) {
    version = materializeLoomdArtifact(target).then(readLocalFullVersion, (error: unknown) => {
      if (
        error instanceof LoomdHostUnsupportedError ||
        error instanceof LoomdArtifactsUnavailableError
      ) {
        return null
      }
      throw error
    })
    // A transient local failure must not stick for the session.
    version.catch(() => bundledVersions.delete(target))
    bundledVersions.set(target, version)
  }
  return version
}
