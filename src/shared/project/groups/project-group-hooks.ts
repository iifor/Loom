import type {
  LoomHooks,
  RepoHookSettings,
  SetupRunPolicy
} from '../../workspace-setup/loom-yaml-hook-types'
import type { SetupConfig } from '../../workspace-setup/hooks/loom-hook-setup-config'
export type GroupHookCheckResult = {
  status?: 'ok' | 'error'
  hasHooks: boolean
  hooks: LoomHooks | null
  mayNeedUpdate: boolean
  unavailable?: 'wsl-distro-stopped' | 'wsl-distro-unverifiable'
  hookSettings?: RepoHookSettings
  setupRunPolicy: SetupRunPolicy
  setupConfig: SetupConfig | null
}
