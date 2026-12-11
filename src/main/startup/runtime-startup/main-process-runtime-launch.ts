import { app, type BrowserWindow } from 'electron'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { MainWindowOpenOptions } from '../../window/main-window/main-window-contracts'
import {
  bindTerminalRuntimeStartupServices,
  startTerminalRuntimeStartupServices
} from '../pty-startup/main-process-pty-startup'
import { installCloudSessionShutdownFlush } from '../cloud-startup/cloud-session-shutdown-flush'
import { triggerStartupNotificationRegistration } from '../../ipc/notifications/startup-notification-registration'
import {
  connectMainProcessConnectorCloud,
  installMainProcessConnectorCloud
} from '../cloud-startup/main-process-connector-startup'
import { mainProcessState as state } from '../main-process-state'
import { logStartupMilestone } from '../diagnostics/startup-diagnostics'
import { scheduleAgentLaunchRecordWarmup } from '../agent-accounts/agent-launch-record-warmup'
import { beginChatJournalStartup, chatJournalHostServing } from './chat-journal-startup'

type RuntimeService = NonNullable<typeof state.core.runtime>

export type MainProcessRuntimeLaunchOptions = {
  openMainWindow: (options?: MainWindowOpenOptions) => BrowserWindow | Promise<BrowserWindow>
  handleMacAppActivation: () => void
}

function installRuntimeRpc(runtime: RuntimeService): OrcaRuntimeRpcServer {
  const runtimeRpc = new OrcaRuntimeRpcServer({
    runtime,
    userDataPath: getCanonicalUserDataPath()
  })
  state.core.runtimeRpc = runtimeRpc
  runtime.setAgentSenderPeerKey(() => runtimeRpc.getE2EEPublicKey())
  return runtimeRpc
}

async function launchDesktopMode(
  runtimeRpc: OrcaRuntimeRpcServer,
  shellPathReady: Promise<void>,
  desktopWindow: BrowserWindow | null,
  openMainWindow: MainProcessRuntimeLaunchOptions['openMainWindow']
): Promise<void> {
  // Retain startup failure on incomplete runtime composition.
  if (!runtimeRpc) {
    throw new Error('runtime_rpc_unavailable')
  }
  // PTY spawn gates permit parallel window/RPC startup without racing daemon-provider adoption.
  const [win, runtimeRpcStartResult] = await Promise.all([
    Promise.resolve(desktopWindow ?? openMainWindow()),
    shellPathReady
      .then(() => runtimeRpc.start())
      .then(
        () => ({ ok: true as const }),
        async (error: unknown) => {
          const { recordRuntimeRpcStartFailure } =
            await import('../../runtime/rpc/server/runtime-rpc-startup-failure')
          recordRuntimeRpcStartFailure(error)
          return { ok: false as const, error }
        }
      )
  ])
  scheduleAgentLaunchRecordWarmup(win)
  chatJournalHostServing()
  if (!runtimeRpcStartResult.ok) {
    // Await i18n only for the failure dialog; parallel launch must not show English fallback to non-English users.
    void state.mainProcessI18nReady.then(async () => {
      const { showRuntimeRpcStartupFailureDialog } =
        await import('../../host/electron-runtime-rpc-startup-failure-dialog')
      showRuntimeRpcStartupFailureDialog(win, runtimeRpcStartResult.error)
    })
  }
  connectMainProcessConnectorCloud()
  // Create the window before awaiting proxy readiness; the request guard already fences fetches.
  await state.initialProxyApplicationReady
  // Request macOS notification permission after reveal or the maximized window can hide it.
  win.once('show', () => {
    // Await i18n so the one-time prompt is not stuck in the English fallback.
    void state.mainProcessI18nReady.then(() => {
      // Initialization failure can leave no Store; do not throw inside Electron listeners.
      const store = state.store
      if (store && store.getOnboarding().closedAt !== null) {
        triggerStartupNotificationRegistration(store)
      }
    })
  })
}

export async function initializeMainProcessRuntimeLaunch(
  options: MainProcessRuntimeLaunchOptions
): Promise<void> {
  const runtime = state.core.runtime
  const shellPathHydration = state.windowsShellPathHydration
  if (!runtime || (process.platform === 'win32' && !shellPathHydration)) {
    throw new Error('Runtime and shell-path services must be initialized before launch')
  }
  if (state.isServeMode) {
    throw new Error('Orca server mode has been removed')
  }
  installCloudSessionShutdownFlush()
  const runtimeRpc = installRuntimeRpc(runtime)
  installMainProcessConnectorCloud()
  const shellPathReady = shellPathHydration ? shellPathHydration.whenReady() : Promise.resolve()
  // Publish the same shell-PATH generation to renderer Git and terminal startup barriers.
  state.shellPathReady = shellPathReady
  // Repair known poisoned DACL before renderer initialization; the ordinary probe finishes too late to prevent its first crash.
  if (process.platform === 'win32') {
    const { repairKnownPoisonedInstallDirBeforeWindow } =
      await import('../windows-install-permissions/windows-install-dir-acl-recovery')
    const aclGate = await repairKnownPoisonedInstallDirBeforeWindow({
      isServeMode: false,
      userDataPath: app.getPath('userData'),
      appVersion: app.getVersion()
    })
    if (aclGate !== 'not-marked' && aclGate !== 'skipped') {
      logStartupMilestone('install-dir-acl-repair-blocking-done', { mode: aclGate })
    }
  }
  let desktopWindow: BrowserWindow | null = null
  if (process.platform === 'win32' && app.isPackaged) {
    const { startWindowsDesktopBeforeShellPathReady } =
      await import('../shell-environment/windows-desktop-shell-path-startup')
    const desktopStartup = startWindowsDesktopBeforeShellPathReady({
      bindServices: bindTerminalRuntimeStartupServices,
      openWindow: (onLoadSettled) =>
        options.openMainWindow({
          revealOnDidFinishLoad: true,
          // A failed load has nothing left to protect, so terminals should not wait out the fallback.
          loadObserver: { onLoaded: onLoadSettled, onError: onLoadSettled }
        }),
      shellPathReady,
      startServices: startTerminalRuntimeStartupServices
    })
    desktopWindow = await desktopStartup.window
  } else {
    // Start AppImage extraction before daemon host selection briefly awaits it.
    if (process.platform === 'linux') {
      void import('../../cli/appimage/appimage-copy-pre-extraction').then(
        ({ startAppImageCopyPreExtraction }) => startAppImageCopyPreExtraction()
      )
    }
    await shellPathReady
    bindTerminalRuntimeStartupServices(Promise.resolve(startTerminalRuntimeStartupServices()))
  }
  beginChatJournalStartup(runtime, false)
  app.on('activate', options.handleMacAppActivation)
  await launchDesktopMode(runtimeRpc, shellPathReady, desktopWindow, options.openMainWindow)
}
