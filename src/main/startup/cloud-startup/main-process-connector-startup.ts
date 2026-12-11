import { join } from 'node:path'
import type { ConnectorCloud } from '../../connector-cloud/connector-cloud'
import { installConnectorHost } from '../../connector-cloud/connector-host-install'
import { browserManager } from '../../browser/guest-lifecycle/manager/browser-manager'
import { installGoogleSetupHostWatch } from '../../google/google-setup-host-watch'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { onSystemResume } from '../../power/system-power-lifecycle'
import { mainProcessState as state } from '../main-process-state'
import { stopQuitService } from '../quit/quit-service-stop'

let cloudExitCommitted = false

export const isMainProcessCloudFenced = (): boolean => cloudExitCommitted

/**
 * The desktop's connector, as this process's own Orca account.
 * Created before the window exists, so its sign-in and sign-out hooks always find it.
 */
export function installMainProcessConnectorCloud(): void {
  if (isMainProcessCloudFenced() || !state.core.runtime || !state.store) {
    return
  }
  const runtime = state.core.runtime
  const userDataPath = getProfileUserDataPath()
  const host = installConnectorHost({
    runtime,
    store: state.store,
    userDataPath,
    kind: 'desktop',
    isFenced: isMainProcessCloudFenced
  })
  installGoogleSetupHostWatch(runtime, {
    setStandingDownloadClaim: (resolver) => browserManager.setStandingDownloadClaim(resolver),
    getWorktreeIdForTab: (id) => browserManager.getWorktreeIdForTab(id),
    keyStagingDir: join(userDataPath, 'google-setup-keys')
  })
  onSystemResume(() => host.refreshLinearLogins())
}
/** This process's connector, for the startup, auth and quit hooks. */
export function mainProcessConnectorCloud(): ConnectorCloud | null {
  return state.core.runtime?.getConnectorCloud() ?? null
}

/** Quit and relaunch: the connector stop taking cloud work before teardown. */
export function fenceMainProcessCloudOnQuit(): void {
  if (cloudExitCommitted) {
    return
  }
  cloudExitCommitted = true
  stopQuitService('connector', () => mainProcessConnectorCloud()?.fence())
}

// Wait for the persisted proxy before making the first request.
export function connectMainProcessConnectorCloud(): void {
  void state.initialProxyApplicationReady.then(() => mainProcessConnectorCloud()?.connect())
}
