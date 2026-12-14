/** Share loomd's profile lock to prevent concurrent desktop/serve writers; Electron's own instance lock cannot fence plain Node. */
import {
  ownProfileIndexInThisProcess,
  releaseProfileIndexInThisProcess
} from '../../loom-profiles/profile-index-store'
import { acquireLoomdInstanceLock } from '../../loomd/instance-lock/loomd-instance-lock'
import type { LoomdInstanceLock } from '../../loomd/instance-lock/loomd-instance-lock-hold'
import { LoomdInstanceLockError } from '../../loomd/instance-lock/loomd-data-root-privacy'
import {
  writeStartupDiagnosticLine,
  type StartupDiagnosticSink
} from '../diagnostics/startup-diagnostics'

export type DesktopProfileLockResult =
  | { state: 'acquired'; lock: LoomdInstanceLock }
  | { state: 'held'; message: string }
  /** Unrelated lock failures preserve legacy desktop startup. */
  | { state: 'unavailable' }

export function acquireDesktopProfileInstanceLock(
  userDataPath: string,
  acquire: typeof acquireLoomdInstanceLock = acquireLoomdInstanceLock,
  write?: StartupDiagnosticSink
): DesktopProfileLockResult {
  try {
    const lock = acquire(userDataPath, {
      role: 'desktop',
      onExclusivityLost: releaseProfileIndexInThisProcess
    })
    // Best effort: a lock left by a dead pid is reclaimed on the next start anyway.
    process.once('exit', () => lock.release())
    ownProfileIndexInThisProcess(userDataPath)
    return { state: 'acquired', lock }
  } catch (error) {
    // A holder this machine cannot judge may still be running: refusing keeps one writer.
    if (
      error instanceof LoomdInstanceLockError &&
      (error.code === 'loomd_instance_lock_held' ||
        error.code === 'loomd_instance_lock_holder_unverifiable')
    ) {
      writeStartupDiagnosticLine(`[single-instance] ${error.message}`, write)
      return { state: 'held', message: error.message }
    }
    // Only live or unverifiable holders block startup; unrelated acquisition errors preserve legacy behavior.
    console.warn('[single-instance] Could not take the shared profile lock:', error)
    return { state: 'unavailable' }
  }
}
