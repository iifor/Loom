import { app, session } from 'electron'
import { configureMacMenuDeadKeyGuard } from '../menu/macos-menu-dead-key'
import * as activation from '../window/activation/foreground-activation-policy'
import { applyElectronProxySettings } from '../network/proxy-settings'
import { installElectronProxyRequestGuard } from '../network/electron-proxy-request-guard'
import { handleElectronProxyLogin } from '../network/electron-proxy-credentials'
import { setNodeDistMirrorSettingReader } from '../node-runtime/node-dist-mirror-setting'
import { handleBrowserGuestLogin } from '../browser/guest-lifecycle/prompts/browser-http-auth-prompt'
import { installMainThreadHangWatchdog } from '../hang-watchdog/main-thread-hang-watchdog'
import { preservePreviousHangDetection } from '../hang-watchdog/previous-hang-detection'
import {
  browserCertificateTrustController,
  browserManager
} from '../browser/guest-lifecycle/manager/browser-manager'
import { browserSiteDisplayController } from '../browser/site-settings/display/browser-site-display-controller'
import { ensureActiveOrcaProfile } from '../orca-profiles/profile-index-store'
import { initializeTeamCapabilities } from '../orca-profiles/cloud-auth/initialize-team-capabilities'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { createProfileStateStoreForStartup } from '../persistence/profile-state/startup/profile-state-startup-authority'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { initializeBrowserClientHostId } from '../browser/client-hosts/lifecycle/browser-client-host-id'
import { scheduleSecretProtectionGapReport } from '../host/deferred-secret-protection-report'
import { neutralizeLegacyTerminalShimDir } from '../pty/shell-startup/legacy-terminal-shim-dir'
import { configureWindowsHostGitEnvironmentReadiness } from '../git/command-runner/host-routing/windows-host-git-environment'
import { applyAppIcon } from '../window/desktop-integration/app-icon'
import { setBrowserNetworkProxySettingsResolver } from '../browser/sessions/proxy/browser-session-proxy'
import { installPreviewProtocolHandlers } from './preview-protocol-handlers'
import { registerLazyDocPreviewGrantHandlers } from '../ipc/register-lazy-doc-preview-grant-handlers'
import {
  initializeBrowserSessionsForApp,
  whenBrowserSessionsReadyForRestoredTabs
} from '../browser/sessions/browser-session-startup'
import { initializeBrowserExtensionSupportIfEnabled } from '../browser/extensions/browser-extension-support'
import { logStartupMilestone } from './diagnostics/startup-diagnostics'
import { writeHttp1CompatibilityMarker } from './network-compatibility/http1-compatibility-marker'
import { mainProcessState as state } from './main-process-state'
import { createStoreNativeSettingsProjection } from '../core-desktop/native-settings-projection'
import { followNativeSettingChanges } from './native-setting-subscriptions'
import { updateGpuAccelerationAboutPanel } from './gpu-recovery/gpu-lifecycle'
import { agentHookServer } from '../agent-hooks/server/agent-hook-server'
import { isAgentStatusHooksEnabled } from '../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import { reportProfileStateWriteFailure } from './profile-startup/profile-state-write-failure'
import { reportProfileStateSaveDelay } from './profile-startup/profile-state-save-delay'

export async function initializeReadyFoundation(): Promise<void> {
  logStartupMilestone('app-ready')
  configureMacMenuDeadKeyGuard()
  // Background automation and a windowless serve must not claim the macOS Dock/menu bar.
  activation.applyBackgroundActivationPolicy({
    serveWithoutDesktopWindow: state.isServeMode,
    warn: console.warn
  })
  installElectronProxyRequestGuard(session.defaultSession)
  app.on('login', (event, webContents, details, authInfo, callback) => {
    handleElectronProxyLogin(
      event,
      webContents,
      details,
      authInfo,
      callback,
      session.defaultSession
    )
    handleBrowserGuestLogin(event, webContents, details, authInfo, callback)
  })
  const canonicalUserDataPath = getCanonicalUserDataPath()
  preservePreviousHangDetection(canonicalUserDataPath)
  const hangWatchdog = installMainThreadHangWatchdog({ userDataPath: canonicalUserDataPath })
  // Install certificate decisions before any webview/headless window can issue TLS.
  app.on(
    'certificate-error',
    (event, webContents, url, error, certificate, callback, isMainFrame) => {
      browserCertificateTrustController.handleCertificateError({
        event,
        webContents,
        url,
        error,
        certificate,
        callback,
        isMainFrame
      })
    }
  )
  const identity = state.devInstanceIdentity
  if (!identity) {
    throw new Error('Development identity is unavailable')
  }
  if (process.platform === 'win32') {
    app.setAppUserModelId(app.isPackaged ? identity.appUserModelId : process.execPath)
  }
  // Post-ready naming preserves packaged Keychain identity; dev already renamed before ready.
  app.setName(identity.appName)
  // Older builds put an unread count on the dock icon; clear any that is still showing.
  if (process.platform === 'darwin') {
    app.dock?.setBadge('')
  }
  updateGpuAccelerationAboutPanel()
  if (state.isServeMode) {
    // Profile loading can decrypt and hang; fence unreachable keychains first.
    const { withholdUnreachableKeychainForServe } = await import('../host/serve-keychain-guard')
    await withholdUnreachableKeychainForServe({
      usesMockKeychain: app.commandLine.hasSwitch('use-mock-keychain')
    })
  }
  const profile = ensureActiveOrcaProfile()
  state.activeOrcaProfile = profile
  await initializeTeamCapabilities(getProfileUserDataPath(), profile.profile)
  // Read durable browser hosting ID before window argv stamps it or renderer and lease ownership diverge.
  initializeBrowserClientHostId(profile.profileDirectory)
  const profileState = await createProfileStateStoreForStartup({
    userDataPath: getProfileUserDataPath(),
    dataFile: profile.dataFile,
    databaseFile: profile.stateDatabaseFile,
    profileId: profile.profile.id,
    runtime: 'desktop',
    onboardingAgentSurfaceLaunch: activation.isBackgroundLaunch() ? 'background' : 'interactive',
    initializeHomeWorkspace: !state.isServeMode,
    storageAuthority: state.isServeMode ? 'runtime' : 'desktop',
    onPersistenceFailure: reportProfileStateWriteFailure,
    onPersistenceSaveDelayChanged: reportProfileStateSaveDelay
  })
  state.profileStateStartup = {
    backend: profileState.backend,
    classification: profileState.classification,
    runtime: 'desktop',
    migrated: profileState.migrated
  }
  const store = profileState.store
  state.store = store
  const nativeSettings = createStoreNativeSettingsProjection(store)
  state.nativeSettings = nativeSettings
  hangWatchdog?.setMenuBarIconSetting(nativeSettings.getSettings().showMenuBarIcon !== false)
  setNodeDistMirrorSettingReader(() => store.getSettings().nodeDistMirrorUrl)
  // Publish proxy readiness before guarding default-session requests; network awaits it, while window creation can proceed.
  state.initialProxyApplicationReady = applyElectronProxySettings(
    nativeSettings.getSettings()
  ).then(
    (result) => {
      if (result.source === 'invalid-settings') {
        // STA-3442: log invalid configured proxies so DIRECT fallback is diagnosable.
        console.warn('[proxy] persisted proxy settings are invalid; using direct networking')
      }
    },
    () => {
      console.warn('[proxy] Failed to apply network proxy settings')
    }
  )
  installElectronProxyRequestGuard(session.defaultSession)
  // Wait for profile-sidecar location, then defer potentially blocking OS-keyring probes past first paint (STA-5765).
  scheduleSecretProtectionGapReport({
    dataFile: profile.dataFile,
    force: process.env.ORCA_ALWAYS_REPORT_SECRET_PROTECTION === '1',
    deferUntilFirstWindow: !state.isServeMode,
    skipInDevelopment: !app.isPackaged
  })
  // Bind the profile host-key sidecar before connects or accepted trust records silently vanish each launch.
  // Neutralize legacy shims before PTY handlers, including headless serve which never opens a main window.
  neutralizeLegacyTerminalShimDir(app.getPath('userData'))
  const applyWindowsShellPath = (settings: ReturnType<typeof store.getSettings>): void => {
    const hydration = state.windowsShellPathHydration
    if (!hydration) {
      return
    }
    const { terminalWindowsShell: shell, terminalWindowsPowerShellImplementation: ps } = settings
    if (app.isPackaged) {
      void hydration.hydrate(shell, ps)
    } else {
      hydration.configure(shell, ps)
    }
  }
  if (process.platform === 'win32') {
    const { createWindowsShellPathHydration } =
      await import('./shell-environment/windows-shell-path-hydration')
    const windowsShellPathHydration = createWindowsShellPathHydration()
    state.windowsShellPathHydration = windowsShellPathHydration
    configureWindowsHostGitEnvironmentReadiness(windowsShellPathHydration.whenReady)
    applyWindowsShellPath(store.getSettings())
  } else {
    state.windowsShellPathHydration = null
    configureWindowsHostGitEnvironmentReadiness(null)
  }
  logStartupMilestone('store-loaded')
  // Refresh the tiny pre-ready marker so next launch avoids reparsing settings.
  writeHttp1CompatibilityMarker(
    canonicalUserDataPath,
    nativeSettings.getSettings().electronHttp1CompatibilityMode === true,
    profile.profile.id
  )
  followNativeSettingChanges(nativeSettings, {
    canonicalUserDataPath,
    profileId: profile.profile.id,
    hangWatchdog
  })
  store.onSettingsChanged((updates, settings) => {
    if (
      ('terminalWindowsShell' in updates || 'terminalWindowsPowerShellImplementation' in updates) &&
      process.platform === 'win32'
    ) {
      applyWindowsShellPath(settings)
    }
    if ('agentStatusHooksEnabled' in updates) {
      agentHookServer.setStatusHooksEnabled(isAgentStatusHooksEnabled(settings))
    }
  })
  applyAppIcon(nativeSettings.getSettings().appIcon)
  if (!app.isPackaged) {
    const { shouldSuppressDevEducation, suppressDevEducationForStore } =
      await import('./profile-startup/dev-education-suppression')
    if (shouldSuppressDevEducation({ isDev: true })) {
      suppressDevEducationForStore(store)
    }
  }
  // Install the proxy resolver before partitions materialize.
  setBrowserNetworkProxySettingsResolver(() => nativeSettings.getSettings())
  installPreviewProtocolHandlers()
  registerLazyDocPreviewGrantHandlers()
  // Session setup needs the extension support decision before loading profiles.
  await initializeBrowserExtensionSupportIfEnabled({
    enabled: nativeSettings.getSettings().browserExtensionsEnabled !== false,
    savedBrowserTabs: store
  })
  // Desktop webviews and runtime commands share sessions; initialize without waiting for renderer IPC.
  await initializeBrowserSessionsForApp({
    orcaProfileId: profile.profile.id,
    profileDirectory: profile.profileDirectory,
    // Sweep against current SSH targets or live target cookie jars look orphaned.
    listLocalSshTargetIds: () => {
      const currentStore = state.store
      if (!currentStore) {
        // An empty list would delete every SSH jar; throw to skip sweeping when the store is unavailable.
        throw new Error('ssh target store unavailable at partition sweep')
      }
      return currentStore.getSshTargets().map((target) => target.id)
    }
  })
  browserSiteDisplayController.followZoomSettings(nativeSettings)
  browserManager.setSiteDisplayController(browserSiteDisplayController)
  await whenBrowserSessionsReadyForRestoredTabs()
}
