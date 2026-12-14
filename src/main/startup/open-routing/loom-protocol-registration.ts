import type { App } from 'electron'

/**
 * Registers `loom://` with Windows, which NSIS installs leave unregistered; macOS reads it from
 * Info.plist and Linux packages from the desktop entry. Only packaged desktop launches register,
 * so dev, test and serve runs never take over the machine's handler.
 */
export function registerLoomProtocolClient(
  app: Pick<App, 'isPackaged' | 'isDefaultProtocolClient' | 'setAsDefaultProtocolClient'>,
  options: { platform: NodeJS.Platform; desktopLaunch: boolean }
): boolean {
  if (options.platform !== 'win32' || !app.isPackaged || !options.desktopLaunch) {
    return false
  }
  if (app.isDefaultProtocolClient('loom')) {
    return false
  }
  try {
    return app.setAsDefaultProtocolClient('loom')
  } catch (error) {
    console.warn('[protocol] Failed to register loom:// links:', error)
    return false
  }
}
