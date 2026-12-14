// In-place WSL moves require the desktop-launched loomd in the source distro to own the unchanged paths.
import type { LoomdMigrationManifestSource } from '../../../shared/loomd-migration/loomd-migration-manifest'
import { isLoomdMigrationLocalWslSource } from '../../../shared/loomd-migration/loomd-migration-source-kind'
import { isWslHostLoomdProcess } from '../../wsl/filesystem/wsl-guest-windows-drive-path'
import { LOOMD_WSL_DISTRO_GUID_ENV } from '../../../shared/remote-runtime/serve-supervisor/loomd-server-launch-env'

export const LOOMD_MIGRATION_SOURCE_NOT_THIS_HOST = 'loomd_migration_source_not_this_host'

export function servesLocalWslMigrationSource(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean {
  return isWslHostLoomdProcess(env, platform)
}

// E2E hosts stand in for a WSL host's loomd; a real one is identified by isWslHostLoomdProcess.
export const LOOM_E2E_WSL_MOVE_DESTINATION_ENV = 'LOOM_E2E_WSL_MOVE_DESTINATION'

/**
 * Whether this host is a WSL move's destination: it installs moved panes' terminal history and
 * serves their stored scrollback. Every other host keeps that wire surface off.
 */
export function servesWslMovedPaneHistory(env: NodeJS.ProcessEnv = process.env): boolean {
  return isWslHostLoomdProcess(env) || env[LOOM_E2E_WSL_MOVE_DESTINATION_ENV] === '1'
}

export function assertLoomdMigrationSourceServedHere(
  source: LoomdMigrationManifestSource,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): void {
  if (!isLoomdMigrationLocalWslSource(source)) {
    return
  }
  // WSL distro names and their UNC forms are case-insensitive.
  const distro = env.WSL_DISTRO_NAME?.trim().toLowerCase()
  if (!servesLocalWslMigrationSource(env, platform) || distro !== source.distro.toLowerCase()) {
    throw new Error(LOOMD_MIGRATION_SOURCE_NOT_THIS_HOST)
  }
  // Re-registering a distro reuses its name, not its files; require its registry ID when supplied.
  const guid = env[LOOMD_WSL_DISTRO_GUID_ENV]?.trim().toLowerCase()
  if (source.distroGuid !== undefined && guid !== source.distroGuid.toLowerCase()) {
    throw new Error(LOOMD_MIGRATION_SOURCE_NOT_THIS_HOST)
  }
}
