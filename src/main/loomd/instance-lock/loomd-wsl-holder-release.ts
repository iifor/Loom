/**
 * Lets a WSL distro stop once its loomd idle-stops with nothing left to keep (R40). The desktop's
 * holder keeps the distro up; it reads this request and ends after loomd's pid exits.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { LOOMD_WSL_HOLDER_RELEASE_FILENAME } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-idle-exit'
import { writeSecureFile } from '../../../shared/secure-storage/secure-file'
import { LOOMD_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/loomd-server-launch-env'
import type { LoomdDaemonRetirement } from '../daemon/loomd-daemon-retirement'

export function loomdWslHolderReleasePath(userDataPath: string): string {
  return join(userDataPath, LOOMD_WSL_HOLDER_RELEASE_FILENAME)
}

/**
 * Only a WSL-host launch has a holder, and only a daemon that proved itself empty and left shows
 * no terminal would die with the distro. Why the launch marker: a setsid'd loomd may lack WSL_DISTRO_NAME.
 */
export function idleStopMayReleaseWslHolder(
  env: NodeJS.ProcessEnv,
  daemon: LoomdDaemonRetirement
): boolean {
  return env[LOOMD_WSL_HOST_ENV] === '1' && daemon.retirement === 'retired'
}

export function requestLoomdWslHolderRelease(userDataPath: string, pid = process.pid): void {
  writeSecureFile(loomdWslHolderReleasePath(userDataPath), `${pid}\n`)
}

/**
 * A starting loomd may be given work, so any earlier request no longer stands. WSL-host launches
 * only; never throws, so a locked or unwritable data root cannot fail a start or a stop.
 */
export function withdrawLoomdWslHolderRelease(
  userDataPath: string,
  env: NodeJS.ProcessEnv = process.env
): void {
  if (env[LOOMD_WSL_HOST_ENV] !== '1') {
    return
  }
  try {
    rmSync(loomdWslHolderReleasePath(userDataPath), { force: true })
  } catch (error) {
    console.error('[loomd] could not withdraw the WSL holder release request:', error)
  }
}
