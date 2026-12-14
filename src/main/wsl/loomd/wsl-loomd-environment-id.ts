import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslLoomdHostTarget } from './wsl-loomd-host-target'

const WSL_LOOMD_ENVIRONMENT_ID_PREFIX = 'wsl:'

/** Every registered WSL host's environment id. */
export function defaultWslLoomdEnvironmentId(distro: string): string {
  return `${WSL_LOOMD_ENVIRONMENT_ID_PREFIX}${wslDistroHolderKey(distro)}`
}

/** Synchronous, for callers that only hold an environment id. */
export function isWslLoomdEnvironmentId(environmentId: string): boolean {
  return environmentId.startsWith(WSL_LOOMD_ENVIRONMENT_ID_PREFIX)
}

/** The deploy target for a distro; an explicit environment id or label wins. */
export function wslLoomdHostTarget(
  distro: string,
  options: { environmentId?: string; label?: string }
): WslLoomdHostTarget {
  return {
    kind: 'wsl',
    id: options.environmentId ?? defaultWslLoomdEnvironmentId(distro),
    distro,
    label: options.label ?? distro
  }
}
