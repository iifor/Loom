import { app } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { setMainUiLanguage } from '../../i18n/main-i18n'
import { rebuildAppMenu } from '../../menu/register-app-menu'
import { rebuildSystemTrayMenu } from '../../tray/system-tray'
import type { AgentAwakeService } from '../../power/agent-awake-service'
import { isAgentStatusHooksEnabledForAgent } from '../../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import { applyElectronProxySettings } from '../../network/proxy-settings'
import { applyBrowserSessionProxies } from '../../browser/sessions/proxy/browser-session-proxy'
import { browserSessionRegistry } from '../../browser/sessions/profiles/browser-session-registry'
import { prepareLocalWorktreeRootsForRepos } from '../../workspaces/creation/worktree-root-preparation'
import { scheduleCurrentWorktreeBaseDirectoryWatcherSync } from '../worktrees/creation/worktree-base-directory-watcher'
import { haveSameDisabledTuiAgents } from '../../../shared/agent-launch/catalog/tui-agent-selection'
import { normalizeComputerAwakeMode } from '../../../shared/app-lifecycle/computer-awake-mode'
import { hermesLaunchNeedsPlugin } from '../../hermes/hermes-arguments-profile'

// Electron menus do not react to settings; rebuild appearance checkboxes after writes.
const APPEARANCE_MENU_KEYS: readonly (keyof GlobalSettings)[] = [
  'showTasksButton',
  'showAutomationsButton',
  'showMobileButton',
  'showTitlebarAppName'
]

export async function applySettingsUpdateSideEffects(args: {
  store: Store
  agentAwakeService?: AgentAwakeService
  sanitizedArgs: Partial<GlobalSettings>
  before: GlobalSettings
  result: GlobalSettings
}): Promise<void> {
  const { store, agentAwakeService, sanitizedArgs, before, result } = args

  const proxySettingsChanged =
    ('httpProxyUrl' in sanitizedArgs && before.httpProxyUrl !== result.httpProxyUrl) ||
    ('httpProxyBypassRules' in sanitizedArgs &&
      before.httpProxyBypassRules !== result.httpProxyBypassRules)
  if (proxySettingsChanged) {
    // Start every authority before yielding so requests cannot enter between their barriers.
    const [defaultSessionResult, browserSessionsResult] = await Promise.allSettled([
      applyElectronProxySettings(result),
      applyBrowserSessionProxies(browserSessionRegistry.listProfiles(), result)
    ])
    if (defaultSessionResult.status === 'rejected') {
      console.warn('[settings] failed to apply network proxy settings')
    }
    if (browserSessionsResult.status === 'rejected') {
      console.warn('[settings] failed to apply network proxy settings to browser sessions')
    }
  }
  if ('computerAwakeMode' in sanitizedArgs || 'keepComputerAwakeWhileAgentsRun' in sanitizedArgs) {
    agentAwakeService?.setMode(
      normalizeComputerAwakeMode(result.computerAwakeMode, result.keepComputerAwakeWhileAgentsRun)
    )
  }
  const { getClaudeAgentViewService } = await import('../../claude/agent-view/agent-view-service')
  await getClaudeAgentViewService().reconcile(result)
  const hookSettingChanged =
    ('agentStatusHooksEnabled' in sanitizedArgs &&
      (result.agentStatusHooksEnabled ||
        before.agentStatusHooksEnabled !== result.agentStatusHooksEnabled)) ||
    ('disabledTuiAgents' in sanitizedArgs &&
      !haveSameDisabledTuiAgents(before.disabledTuiAgents, result.disabledTuiAgents))
  const hermesOnly = !hookSettingChanged && hermesLaunchNeedsPlugin(before, result)
  if (hookSettingChanged || hermesOnly) {
    try {
      const { applyAgentStatusHooksEnabled } =
        await import('../../agent-hooks/installation/managed-agent-hook-controls')
      await applyAgentStatusHooksEnabled(result.agentStatusHooksEnabled, result, {
        agents: hermesOnly ? ['hermes'] : undefined,
        userInitiated: true,
        shouldHydrateShellPath: app.isPackaged,
        shouldContinue: (agent) => isAgentStatusHooksEnabledForAgent(store.getSettings(), agent)
      })
    } catch (error) {
      console.warn('[settings] failed to reconcile managed agent hooks:', error)
    }
  }
  if ('uiLanguage' in sanitizedArgs && before.uiLanguage !== result.uiLanguage) {
    await setMainUiLanguage(result.uiLanguage)
    rebuildAppMenu()
    rebuildSystemTrayMenu()
  }
  if (
    ('workspaceDir' in sanitizedArgs && before.workspaceDir !== result.workspaceDir) ||
    ('nestWorkspaces' in sanitizedArgs && before.nestWorkspaces !== result.nestWorkspaces)
  ) {
    void prepareLocalWorktreeRootsForRepos(store)
    scheduleCurrentWorktreeBaseDirectoryWatcherSync()
  }
  if (APPEARANCE_MENU_KEYS.some((key) => key in sanitizedArgs)) {
    rebuildAppMenu()
  }
}
