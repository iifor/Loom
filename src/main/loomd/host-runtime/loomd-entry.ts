import process from 'node:process'
import { startBackendCore } from '../../backend/core-runtime'
import { resolveUserDataPath } from './loomd-app-paths'
import { prepareLoomdCliLauncher } from '../serve-startup/loomd-cli-launcher'
import { installLoomdHostAdapters, runLoomdQuitHandlers } from './loomd-host-adapters'
import { prepareLoomdSecretStoreAndMigrate } from '../credentials/loomd-secret-store-startup'
import type { LoomdHandle, LoomdOptions } from '../serve-startup/loomd-start-contract'
import { stampRuntimeSourceEnv } from '../../../shared/remote-runtime/host-catalog/runtime-source-env'
import { LOOM_SERVE_SUPERVISED_ENV } from '../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'
import { trackManagedProviderRelayOwnership } from '../../provider-relay/provider-relay-ownership'

/** Resolve after transport readiness publishes the desktop-compatible serve payload. */
export async function startLoomd(options: LoomdOptions = {}): Promise<LoomdHandle> {
  installLoomdHostAdapters()
  trackManagedProviderRelayOwnership()
  // Worker-row writers read the boot id synchronously; prime it before any worker starts.
  void import('../../system/system-boot').then(({ readSystemBootId }) => readSystemBootId())
  // Inherited terminal identity must not fence loomd’s CLI children to the launching desktop.
  stampRuntimeSourceEnv(process.env, null)
  const userDataPath = resolveUserDataPath()
  // Override inherited data roots so CLI-shared Codex homes resolve on this host.
  process.env.LOOM_USER_DATA_PATH = userDataPath
  return startBackendCore({
    userDataPath,
    supervised: process.env[LOOM_SERVE_SUPERVISED_ENV] === '1',
    options,
    prepareCliLauncher: prepareLoomdCliLauncher,
    prepareSecrets: prepareLoomdSecretStoreAndMigrate,
    runQuitHandlers: runLoomdQuitHandlers
  })
}
