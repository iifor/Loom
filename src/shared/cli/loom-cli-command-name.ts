import { getAppEnvironment, hasAppEnvironment } from '../app-lifecycle/app-environment'

export function getLoomCliCommandNameForPlatform(platform: NodeJS.Platform): string {
  if (platform === 'linux') {
    return 'loom-ide'
  }
  if (platform === 'win32') {
    return 'loom.cmd'
  }
  return 'loom'
}

/** The GNOME-conflict `loom-ide` rename is desktop-only: SSH relays and headless Loom servers put plain `loom` on PATH. */
export function skipsLinuxLoomCliRename(isRemote: boolean | undefined): boolean {
  if (isRemote) {
    return true
  }
  // Only a headless server publishes its own launcher; Windows ones (WSL launches) keep the rename.
  const launcher = hasAppEnvironment() ? getAppEnvironment().getCliLauncherPath?.() : null
  return launcher?.endsWith('/loom') ?? false
}
