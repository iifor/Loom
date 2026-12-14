import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { LOOMD_CLI_PACKAGE_FILENAME } from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import {
  setAppEnvironment,
  type AppEnvironment
} from '../../../shared/app-lifecycle/app-environment'
import { createNodeServiceEnvironment } from '../../backend/node-service-environment'
import { setSecretStore } from '../../../shared/secure-storage/secret-store'
import { resolveLoomdInstallRoot, resolveLoomdPath } from './loomd-app-paths'
import { getLoomdCliLauncherPath } from '../serve-startup/loomd-cli-launcher'
import { createLoomdSecretStore, type LoomdSecretStore } from '../credentials/loomd-secret-store'

let quitRegisteredHandlers = (): void => {}

export function runLoomdQuitHandlers(): void {
  quitRegisteredHandlers()
}

function createNodeAppEnvironment(): AppEnvironment {
  const host = createNodeServiceEnvironment({
    getPath: resolveLoomdPath,
    getAppPath: () => resolveLoomdInstallRoot(),
    getVersion: () => process.env.LOOM_VERSION ?? '0.0.0-loomd',
    isPackaged: () => true,
    getCliLauncherPath: getLoomdCliLauncherPath
  })
  quitRegisteredHandlers = host.runQuitHandlers
  return host.environment
}

let loomdSecretStore: LoomdSecretStore | null = null

export async function prepareLoomdSecretStore(
  keyDir: string,
  userDataPath: string
): Promise<boolean> {
  if (!loomdSecretStore) {
    throw new Error('loomd_secret_store_not_installed — call installLoomdHostAdapters() first')
  }
  return loomdSecretStore.prepare({ keyDir, userDataPath })
}

/** Stamp the bundle’s own release so inherited desktop versions cannot misidentify this server. */
export function stampLoomdAppVersion(installRoot: () => string = resolveLoomdInstallRoot): void {
  let version: unknown
  try {
    const path = join(installRoot(), ...LOOMD_CLI_PACKAGE_FILENAME.split('/'))
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    version = parsed && typeof parsed === 'object' && 'version' in parsed ? parsed.version : null
  } catch {
    return
  }
  if (typeof version === 'string' && version.length > 0) {
    process.env.LOOM_APP_VERSION = version
  }
}

export function installLoomdHostAdapters(): void {
  stampLoomdAppVersion()
  setAppEnvironment(createNodeAppEnvironment())
  loomdSecretStore = createLoomdSecretStore()
  setSecretStore(loomdSecretStore)
}
