// Older hosts lack terminalCensus; absent capability means unverifiable, never zero terminals.
export const LOOMD_TERMINAL_CENSUS_RUNTIME_CAPABILITY = 'loomd.terminal-census.v1' as const
export const LOOMD_MANAGED_STOP_FENCE_RUNTIME_CAPABILITY = 'loomd.managed-stop-fence.v1' as const

// Absent capability refuses migration operations instead of calling missing methods on older hosts.
export const LOOMD_MIGRATION_CATALOG_RUNTIME_CAPABILITY = 'loomd.migration-catalog.v1' as const

// Abort by reference releases fences whose manifest cannot fit a request (before #30836). Older hosts lack this method.
export const LOOMD_MIGRATION_CATALOG_ABORT_BY_REFERENCE_RUNTIME_CAPABILITY =
  'loomd.migration-catalog-abort-by-reference.v1' as const

// Gate each non-SSH source kind: older destinations strip source.kind and could misread WSL as SSH.
// Advertise local-wsl only once the destination parses that discriminator.
export const LOOMD_MIGRATION_LOCAL_WSL_SOURCE_RUNTIME_CAPABILITY =
  'loomd.migration-source.local-wsl.v1' as const

// The blob channel also requires each installed kind’s loomd.migration-blob.<kind>.v1 capability.
export const LOOMD_MIGRATION_BLOB_CHANNEL_RUNTIME_CAPABILITY = 'loomd.migration-blob.v1' as const

// Push desktop-owned host accounts (WSL) only to hosts supporting accounts.setHostLaunchEnv.
export const HOST_ACCOUNT_LAUNCH_ENV_RUNTIME_CAPABILITY = 'accounts.host-launch-env.v1' as const

// settings.update accepts nativeChatAutoName, so a WSL host's chat naming follows the desktop switch.
export const HOST_CHAT_AUTO_NAME_SETTING_RUNTIME_CAPABILITY =
  'settings.native-chat-auto-name.v1' as const

// settings.update accepts antigravityChatNaming, so a WSL host's Antigravity naming follows the desktop switch.
export const HOST_ANTIGRAVITY_CHAT_NAMING_SETTING_RUNTIME_CAPABILITY =
  'settings.antigravity-chat-naming.v1' as const

// Older loomds reject --reclaim-stale-lock; without this capability offer manual instructions.
export const LOOMD_STALE_LOCK_RECLAIM_RUNTIME_CAPABILITY = 'loomd.stale-lock-reclaim.v1' as const

// A WSL host's Remove asks host.peerDesktops before ending a server other desktops may share.
export const LOOMD_PEER_DESKTOPS_RUNTIME_CAPABILITY = 'loomd.peer-desktops.v1' as const

// A socket whose handshake carries the passive client capability only watches: idle exit ignores it.
// Advertised so a client can tell whether its passive socket will be ignored; sending it is always safe.
export const LOOMD_IDLE_PASSIVE_CLIENTS_RUNTIME_CAPABILITY =
  'loomd.idle-passive-clients.v1' as const
export const IDLE_PASSIVE_CLIENT_CAPABILITY = 'client.idle-passive.v1' as const

// A desktop control socket that may stay open while its host idles: the socket alone doesn't hold
// idle exit, but its ordinary requests still count as use (probes, declarations, streams don't).
// Not the passive capability: older loomds would ignore every request on it.
export const LOOMD_IDLE_PASSIVE_CONTROL_RUNTIME_CAPABILITY =
  'loomd.idle-passive-control.v1' as const
export const IDLE_PASSIVE_CONTROL_CLIENT_CAPABILITY = 'client.idle-passive-control.v1' as const

// repo.add honours allowWindowsDrive for a folder project. Older hosts drop the field and refuse,
// so a client offers the agents-only Windows-drive folder only to a host advertising this.
export const WSL_HOST_WINDOWS_DRIVE_FOLDER_RUNTIME_CAPABILITY =
  'repo.add.windows-drive-folder.v1' as const

export const LOOMD_RUNTIME_CAPABILITIES = [
  WSL_HOST_WINDOWS_DRIVE_FOLDER_RUNTIME_CAPABILITY,
  LOOMD_STALE_LOCK_RECLAIM_RUNTIME_CAPABILITY,
  LOOMD_TERMINAL_CENSUS_RUNTIME_CAPABILITY,
  LOOMD_MANAGED_STOP_FENCE_RUNTIME_CAPABILITY,
  LOOMD_MIGRATION_CATALOG_RUNTIME_CAPABILITY,
  LOOMD_MIGRATION_CATALOG_ABORT_BY_REFERENCE_RUNTIME_CAPABILITY,
  HOST_ACCOUNT_LAUNCH_ENV_RUNTIME_CAPABILITY,
  HOST_CHAT_AUTO_NAME_SETTING_RUNTIME_CAPABILITY,
  HOST_ANTIGRAVITY_CHAT_NAMING_SETTING_RUNTIME_CAPABILITY,
  LOOMD_PEER_DESKTOPS_RUNTIME_CAPABILITY,
  LOOMD_IDLE_PASSIVE_CLIENTS_RUNTIME_CAPABILITY,
  LOOMD_IDLE_PASSIVE_CONTROL_RUNTIME_CAPABILITY
] as const
