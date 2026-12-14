import type { ManagedLoomdPreloadApi } from '../../../../../preload/api/runtime/managed-loomd-api'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

/** Web fallback stubs cannot manage SSH hosts. */
export function getManagedLoomdApi(): ManagedLoomdPreloadApi | undefined {
  return isWebClientLocation() ? undefined : window.api.runtimeEnvironments.managedLoomd
}
