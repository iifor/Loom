import { join } from 'node:path'
import { hashLoomdLauncher } from '../../../shared/remote-runtime/loomd-distribution/loomd-build-identity'
import { LOOMD_LAUNCHER_FILENAME } from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'

export function computeLocalLoomdBuildHash(localLoomdDir: string): string {
  return hashLoomdLauncher(join(localLoomdDir, LOOMD_LAUNCHER_FILENAME))
}
