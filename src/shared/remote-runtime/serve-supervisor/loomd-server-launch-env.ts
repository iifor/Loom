import { LOOMD_IDLE_TIMEOUT_ENV } from '../loomd-lifecycle/loomd-idle-exit'
import { LOOMD_MANAGED_ACTIVATION_ROOT_ENV } from './loomd-managed-launch-env'

/** WSL-host launch marker; SSH guests and WSLg retain their original PATH. */
export const LOOMD_WSL_HOST_ENV = 'LOOM_WSL_LOOMD_HOST'

/** Desktop-provided registry ID; guests cannot read it themselves. */
export const LOOMD_WSL_DISTRO_GUID_ENV = 'LOOM_WSL_DISTRO_GUID'

/** The AppImage file `loom serve` runs from: loomd's slot has no Electron, so its browser helper launches this. */
export const LOOM_SERVE_APPIMAGE_ENV = 'LOOM_SERVE_APPIMAGE'

/**
 * What a client puts in a server's launch env. A user's own `loomd` started from one of the
 * server's shells is not that server, so every pane scrubs these.
 */
export const LOOMD_SERVER_LAUNCH_ENV_KEYS = [
  // Not client-managed.
  LOOMD_MANAGED_ACTIVATION_ROOT_ENV,
  // Keeps the default idle window.
  LOOMD_IDLE_TIMEOUT_ENV,
  // Not a WSL host: no migration capabilities, no /mnt/c refusal, no account-push wait.
  LOOMD_WSL_HOST_ENV,
  LOOMD_WSL_DISTRO_GUID_ENV,
  // A user's own loomd must look up its own installed app.
  LOOM_SERVE_APPIMAGE_ENV
] as const
