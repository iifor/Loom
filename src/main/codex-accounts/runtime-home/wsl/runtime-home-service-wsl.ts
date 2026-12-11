import { join, win32 as pathWin32 } from 'node:path'
import { parseWslUncPath, toWindowsWslUncPath } from '../../../../shared/file-access/wsl-paths'
import { getSelectedCodexAccountIdForTarget } from '../../account-management/runtime-selection'
import type { CodexAccountSelectionTarget } from '../../../../shared/agent-accounts/codex/codex-selection-lane'
import { getDefaultWslDistro } from '../../../wsl/discovery/distro-catalog'
import type { CodexManagedAccount } from '../../../../shared/agent-accounts/managed-account-types'
import type { CodexRateLimitHomeResolution } from '../runtime-home-service-types'
import { CodexRuntimeHomeWslCore } from '../credentials/runtime-home-service-wsl-core'

export abstract class CodexRuntimeHomeWsl extends CodexRuntimeHomeWslCore {
  protected getPreparedWslRateLimitHome(
    target: CodexAccountSelectionTarget,
    pinnedWslDistro?: string
  ): CodexRateLimitHomeResolution {
    // Unpinned polls pin the resolved default, as they always read that distro's lane.
    const distro = pinnedWslDistro ?? this.resolveWslDefaultTarget(target).wslDistro?.trim()
    const home = this.resolveWslCodexHomeForSelection(target, {
      pinnedWslDistro: distro || undefined
    })
    return {
      kind: 'ready',
      codexHomePath: home.path,
      ...(distro && home.path
        ? {
            readingAccount: {
              accountId: home.account?.id ?? null,
              runtime: 'wsl',
              wslDistro: distro
            }
          }
        : {})
    }
  }

  /**
   * `probeHome: false` never runs wsl.exe for the guest home: an uncached one reads as unknown.
   * `pinnedWslDistro` names the distro for paths, probes and the account lane, as launch's target does.
   */
  protected getWslCodexHomePathForSelection(
    target: CodexAccountSelectionTarget,
    options: { probeHome?: boolean; pinnedWslDistro?: string } = {}
  ): string | null {
    return this.resolveWslCodexHomeForSelection(target, options).path
  }

  /** `account` is set only when the path is that account's own home, not a System default fallback. */
  private resolveWslCodexHomeForSelection(
    target: CodexAccountSelectionTarget,
    options: { probeHome?: boolean; pinnedWslDistro?: string }
  ): { path: string | null; account: CodexManagedAccount | null } {
    const settings = this.store.getSettings()
    const pathTarget: CodexAccountSelectionTarget = options.pinnedWslDistro
      ? { runtime: 'wsl', wslDistro: options.pinnedWslDistro }
      : this.resolveWslDefaultTarget(target)
    // A pin names the distro, so the account is that distro's lane, exactly as launch reads it.
    const account = this.getActiveAccount(
      settings.codexManagedAccounts,
      getSelectedCodexAccountIdForTarget(settings, options.pinnedWslDistro ? pathTarget : target)
    )
    if (account) {
      const accountHome = this.getWslLaunchCodexHomePath(account, pathTarget.wslDistro?.trim())
      if (accountHome) {
        return { path: accountHome, account }
      }
    }
    return {
      path: this.getWslSystemCodexHomePath(options.pinnedWslDistro ? pathTarget : target, options),
      account: null
    }
  }

  protected getWslLaunchCodexHomePath(
    account: CodexManagedAccount,
    targetDistro: string | undefined
  ): string | null {
    const wslHome = this.getWslManagedHomeIdentity(account)
    if (!wslHome) {
      return null
    }
    const accountDistro = wslHome.distro
    if (targetDistro && accountDistro.toLowerCase() !== targetDistro.toLowerCase()) {
      return null
    }
    if (/^[A-Za-z]:[\\/]/.test(account.managedHomePath)) {
      return toWindowsWslUncPath(wslHome.linuxHomePath, accountDistro)
    }
    return account.managedHomePath || toWindowsWslUncPath(wslHome.linuxHomePath, accountDistro)
  }

  protected joinWslPath(basePath: string, ...segments: string[]): string {
    return parseWslUncPath(basePath)
      ? pathWin32.join(basePath, ...segments)
      : join(basePath, ...segments)
  }

  protected resolveWslDefaultTarget(
    target: CodexAccountSelectionTarget
  ): CodexAccountSelectionTarget {
    if (target.runtime !== 'wsl' || target.wslDistro?.trim()) {
      return target
    }
    const defaultDistro = getDefaultWslDistro()
    return defaultDistro ? { runtime: 'wsl', wslDistro: defaultDistro } : target
  }
}
