import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'

let providerDefaultLoginsOnly = false

export function selectProviderDefaultLogins(): void {
  providerDefaultLoginsOnly = true
}

export function usesProviderDefaultLogins(): boolean {
  return providerDefaultLoginsOnly
}

const localAccountSettings = {
  codexManagedAccounts: [],
  activeCodexManagedAccountId: null,
  activeCodexManagedAccountIdsByRuntime: { host: null, wsl: {} },
  claudeManagedAccounts: [],
  activeClaudeManagedAccountId: null,
  activeClaudeManagedAccountIdsByRuntime: { host: null, wsl: {} },
  automaticAccountSwitching: false,
  artifactSharingEnabled: false,
  agentSkillSharingEnabled: false,
  showArtifactsButton: false
} satisfies Partial<GlobalSettings>

const projectedSettings = new WeakMap<GlobalSettings, GlobalSettings>()

export function readLocalAccountSettings(settings: GlobalSettings): GlobalSettings {
  if (!usesProviderDefaultLogins()) {
    return settings
  }
  const cached = projectedSettings.get(settings)
  if (cached) {
    return cached
  }
  const projected = { ...settings, ...localAccountSettings }
  projectedSettings.set(settings, projected)
  return projected
}

export function omitManagedAccountSettings(
  updates: Partial<GlobalSettings>
): Partial<GlobalSettings> {
  if (!usesProviderDefaultLogins()) {
    return updates
  }
  return Object.fromEntries(
    Object.entries(updates).filter(([key]) => !Object.hasOwn(localAccountSettings, key))
  )
}
