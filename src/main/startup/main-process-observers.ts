import { app, powerMonitor } from 'electron'
import type { Store } from '../persistence/loading-store/store'
import type { UsageWorktreeHistory } from '../usage/worktree-attribution/usage-worktree-history'
import type { AutomationUsageClient } from '../../shared/backend/backend-service-contract'
import { BackendSupervisor } from '../backend-desktop/backend-supervisor'
import { provideHostUsageAnalytics } from '../usage/host-usage-analytics'
import { BACKEND_PUBLIC_USAGE_METHOD } from '../../shared/backend/backend-service-contract'
import { AgentAwakeService } from '../power/agent-awake-service'
import { bindAgentAwakeToHookStatus } from '../power/agent-awake-hook-status-binding'
import { normalizeComputerAwakeMode } from '../../shared/app-lifecycle/computer-awake-mode'
import { registerSystemResumeBroadcast } from '../power/system-resume-broadcast'
import { recordWakeSignal } from '../power/wake-signal-clock'
import { installBackgroundRunAwakeHold } from '../power/background-run-awake-hold'
import { holdPowerSaveBlocker } from '../power/power-save-blocker-hold'
import { isKeepAwakeBlockedByTeam } from '../power/keep-awake-team-policy'
import { LOOM_CLOUD_TEAM_POLICY_FLAGS } from '../../shared/loom-profiles/loom-cloud-team-policy'
import { onTeamFeatureBlockChanged } from '../loom-profiles/cloud-auth/active-team-capabilities'
import { readDesktopAwayState } from '../notifications/desktop-away-state'
import {
  listCapableSharedControlSockets,
  startDesktopPresenceReporter
} from '../notifications/desktop-presence-reporter'
import { agentHookServer } from '../agent-hooks/server/agent-hook-server'

import { initObservability } from '../observability/index'
import { recordDurableCrashBreadcrumb } from '../crash-reporting/breadcrumbs/durable-crash-breadcrumb'
import { reportPreviousHangDetection } from '../hang-watchdog/previous-hang-detection'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { mainProcessState as state } from './main-process-state'

function feedWakeSignalClock(): () => void {
  const onResume = (): void => recordWakeSignal('resume')
  const onUnlock = (): void => recordWakeSignal('unlock-screen')
  const onUserActive = (): void => recordWakeSignal('user-did-become-active')
  powerMonitor.on('resume', onResume)
  powerMonitor.on('unlock-screen', onUnlock)
  powerMonitor.on('user-did-become-active', onUserActive)
  return () => {
    powerMonitor.off('resume', onResume)
    powerMonitor.off('unlock-screen', onUnlock)
    powerMonitor.off('user-did-become-active', onUserActive)
  }
}

/** Main's power, presence, awake and hang observers; core observers start in composition. */
export function initializeMainProcessObservers(store: Store): void {
  state.unsubscribeSystemResumeBroadcast = registerSystemResumeBroadcast()
  if (process.platform === 'darwin') {
    state.unsubscribeWakeSignalClock = feedWakeSignalClock()
  }
  // Bots' Tidy-up and Look around hold off idle sleep while they run; display sleep is fine.
  installBackgroundRunAwakeHold(() =>
    isKeepAwakeBlockedByTeam() ? () => {} : holdPowerSaveBlocker('prevent-app-suspension')
  )
  state.stopDesktopPresenceReporter = startDesktopPresenceReporter({
    readAway: () => readDesktopAwayState(powerMonitor),
    listTargets: listCapableSharedControlSockets,
    subscribePowerEvents: ({ away, back }) => {
      powerMonitor.on('suspend', away)
      powerMonitor.on('lock-screen', away)
      powerMonitor.on('resume', back)
      powerMonitor.on('unlock-screen', back)
      return () => {
        powerMonitor.off('suspend', away)
        powerMonitor.off('lock-screen', away)
        powerMonitor.off('resume', back)
        powerMonitor.off('unlock-screen', back)
      }
    }
  })
  if (process.platform === 'linux') {
    // Chromium 156 lazily sends ext_idle_notifier_v1.get_idle_notification(5000) without calling
    // connection_->Flush(); warming up before window creation lets first-window Wayland traffic flush it.
    try {
      powerMonitor.getSystemIdleTime()
    } catch {
      // Best-effort warmup must never fail startup.
    }
  }
  state.agentAwakeService = new AgentAwakeService()
  state.agentAwakeService.setBlockedByTeam(isKeepAwakeBlockedByTeam())
  state.agentAwakeService.setMode(
    normalizeComputerAwakeMode(
      store.getSettings().computerAwakeMode,
      store.getSettings().keepComputerAwakeWhileAgentsRun
    )
  )
  // Hydrated rows preserve UI only; only this runtime's live hook events may keep the machine awake.
  state.agentAwakeService.setStatuses([])
  const unsubscribeHookStatus = bindAgentAwakeToHookStatus(agentHookServer, state.agentAwakeService)
  const unsubscribeKeepAwakePolicy = onTeamFeatureBlockChanged(
    LOOM_CLOUD_TEAM_POLICY_FLAGS.keepAwake,
    (blocked) => state.agentAwakeService?.setBlockedByTeam(blocked)
  )
  // WSL-host agents never reach the hook server; their host's own stream reports them on Windows.
  let stopWslHostAgentAwake: (() => void) | null = null
  let wslAwakeDisposed = false
  if (process.platform === 'win32') {
    const awakeService = state.agentAwakeService
    void import('../ipc/wsl/wsl-host-agent-awake-wiring')
      .then(({ startWslHostAgentAwake }) => {
        if (wslAwakeDisposed) {
          return
        }
        stopWslHostAgentAwake = startWslHostAgentAwake(awakeService)
      })
      .catch((error: unknown) =>
        console.warn('[power] Could not load WSL host agent-awake wiring:', error)
      )
  }
  state.unsubscribeAgentAwakeStatusChanges = () => {
    wslAwakeDisposed = true
    unsubscribeHookStatus()
    unsubscribeKeepAwakePolicy()
    stopWslHostAgentAwake?.()
    stopWslHostAgentAwake = null
  }
  initObservability()
  recordDurableCrashBreadcrumb('main_process_lifecycle_started', {
    packaged: app.isPackaged,
    platform: process.platform
  })
  const previousHang = reportPreviousHangDetection(getCanonicalUserDataPath())
  state.hangDetection = previousHang.marker
  const { unrecoveredStall } = previousHang
  if (unrecoveredStall && state.crashReports) {
    const store = state.crashReports
    void import('../hang-watchdog/previous-unrecovered-stall-import')
      .then(({ trackUnrecoveredStallImport }) => {
        trackUnrecoveredStallImport(
          import('../hang-watchdog/unrecovered-stall-report')
            .then(async ({ importUnrecoveredStallReport }) =>
              (await importUnrecoveredStallReport(store, unrecoveredStall))
                ? unrecoveredStall.detectedAt
                : null
            )
            .catch((error) => {
              console.warn('[hang-watchdog] Failed to record unrecovered stall:', error)
              return null
            })
        )
      })
      .catch((error) => {
        console.warn('[hang-watchdog] Failed to load unrecovered stall tracker:', error)
      })
  }
}

/** The usage utility process stays a main-owned child; core supplies its worktree history. */
export function startUsageBackend(usageWorktrees: UsageWorktreeHistory): {
  claudeUsage: AutomationUsageClient
  codexUsage: AutomationUsageClient
} {
  // Main owns the core here, serve mode included: never a runtime child, whatever the env switch says.
  const backend = new BackendSupervisor(usageWorktrees, { role: 'usage' })
  state.backend = backend
  // Paired clients get a renderer's usage privileges, never the automation-only methods.
  provideHostUsageAnalytics(
    (call) => backend.callControl(BACKEND_PUBLIC_USAGE_METHOD, call),
    () => app.getPath('userData')
  )
  return {
    claudeUsage: backend.automationClient('claudeUsage'),
    codexUsage: backend.automationClient('codexUsage')
  }
}
