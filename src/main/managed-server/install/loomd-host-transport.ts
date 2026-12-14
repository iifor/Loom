import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { WslLoomdHostTarget } from '../../wsl/loomd/wsl-loomd-host-target'
import type { RemoteInstallTransport } from './remote-install-transport'
import type { LoomdLaunchDetach } from './loomd-remote-launch'

/** Host target for in-place local Linux loomd management without SSH or WSL. */
export type LocalLoomdHostTarget = {
  readonly kind: 'local'
  readonly id: string
  readonly label: string
}

/** Only id/label have the same meaning across host kinds. */
export type LoomdHostTarget = SshTarget | WslLoomdHostTarget | LocalLoomdHostTarget

export function isWslLoomdHostTarget(target: LoomdHostTarget): target is WslLoomdHostTarget {
  return 'kind' in target && target.kind === 'wsl'
}

export function isLocalLoomdHostTarget(target: LoomdHostTarget): target is LocalLoomdHostTarget {
  return 'kind' in target && target.kind === 'local'
}

export type LoomdHostTransport = RemoteInstallTransport & {
  readonly cleanupTransport?: LoomdHostTransport
  getTarget(): LoomdHostTarget
  /** Absent on SSH, which detaches with nohup. */
  readonly loomdLaunchDetach?: LoomdLaunchDetach
  /** Pass client-only host facts at launch; SSH adds none. */
  readonly loomdLaunchEnv?: (
    launch: LoomdLaunchEnvRequest
  ) => Promise<readonly LoomdLaunchEnvEntry[]>
  /** The same host with `signal` also cancelling every command; its cleanup transport stays uncancelled. */
  readonly withOperationSignal?: (signal: AbortSignal) => LoomdHostTransport
  /** POSIX transport whose every host command first runs the fence statement. */
  readonly withCommandFence?: (fence: string) => LoomdHostTransport
}

/** The slot being launched; entries only its own build understands must check the version. */
export type LoomdLaunchEnvRequest = { readonly fullVersion: string }

/** `keep-existing` applies the value only when the launching shell has none, so a user's own setting wins. */
export type LoomdLaunchEnvEntry = readonly [name: string, value: string, mode?: 'keep-existing']
