import type { RuntimeStore } from '../../../runtime/construction/runtime-store-contract'
import {
  getPRAutoRefreshCadence,
  setPRAutoRefreshCadence
} from '../../../../shared/source-control/hosted-review/review-refresh-policy'
import {
  getGitHubCliEnabled,
  setGitHubCliEnabled
} from '../../../../shared/source-control/github-cli-settings'
import { _resetPreflightCache } from '../../../preflight/agent-detection'
import { retimePRRefreshesForCadence } from './pr-refresh-coordinator'

/** Apply this host's PR auto-refresh setting to every main-process poller, now and on change.
 *  Runs for desktop and headless `loom serve` alike, so an operator can cap a shared box. */
export function syncPRAutoRefreshCadence(
  store: Pick<RuntimeStore, 'getSettings' | 'onSettingsChanged'> | null
): void {
  if (!store?.getSettings) {
    return
  }
  setPRAutoRefreshCadence(store.getSettings().prAutoRefresh)
  store.onSettingsChanged?.((updates, settings) => {
    if (!('prAutoRefresh' in updates)) {
      return
    }
    const before = getPRAutoRefreshCadence()
    setPRAutoRefreshCadence(settings.prAutoRefresh)
    if (getPRAutoRefreshCadence() !== before) {
      retimePRRefreshesForCadence()
    }
  })
}

/** Sync the GitHub CLI enabled toggle into main-process gates, preflight cache, and PR refresh. */
export function syncGitHubCliEnabled(
  store: Pick<RuntimeStore, 'getSettings' | 'onSettingsChanged'> | null
): void {
  if (!store?.getSettings) {
    return
  }
  setGitHubCliEnabled(store.getSettings().githubCliEnabled)
  store.onSettingsChanged?.((updates, settings) => {
    if (!('githubCliEnabled' in updates)) {
      return
    }
    const before = getGitHubCliEnabled()
    setGitHubCliEnabled(settings.githubCliEnabled)
    if (getGitHubCliEnabled() !== before) {
      _resetPreflightCache()
      retimePRRefreshesForCadence()
    }
  })
}
