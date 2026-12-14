import { LoomdBindAddressError } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-bind-address'
import { LoomdBundledRuntimeError } from '../runtime-launch/loomd-bundled-runtime'
import { LoomdInstanceLockError } from '../instance-lock/loomd-data-root-privacy'
import { ProfileStateAccessError } from '../../persistence/profile-state/access/profile-state-access-error'
import { LOOMD_EXIT_CONFIGURATION } from './loomd-configuration-exit'
import { SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE } from '../../../shared/app-lifecycle/launch/single-instance-exit-code'
import { LOOMD_EXIT_TERMINALS_NOT_DURABLE } from '../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'
import { LoomdTerminalsNotDurableError } from './loomd-serve-supervision'

export const LOOMD_EXIT_FAILED = 1

export function resolveLoomdExitCode(error: unknown): number {
  // Supervisors wait for an existing holder instead of abandoning the host.
  if (
    error instanceof LoomdInstanceLockError &&
    error.code === 'loomd_instance_lock_holder_unverifiable'
  ) {
    return SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE
  }
  if (error instanceof LoomdTerminalsNotDurableError) {
    return LOOMD_EXIT_TERMINALS_NOT_DURABLE
  }
  return error instanceof LoomdInstanceLockError ||
    error instanceof LoomdBindAddressError ||
    error instanceof LoomdBundledRuntimeError ||
    error instanceof ProfileStateAccessError
    ? LOOMD_EXIT_CONFIGURATION
    : LOOMD_EXIT_FAILED
}
