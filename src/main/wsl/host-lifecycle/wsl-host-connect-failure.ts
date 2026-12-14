import { errorMessage } from '../../../shared/errors/error-message'
import { RemoteRuntimeClientError } from '../../../shared/remote-runtime/remote-runtime-client-error'
import { LoomdHostUnsupportedError } from '../../loomd/diagnostics/loomd-host-unavailable'
import {
  WslDistroNotRunningError,
  WslLoomdLaunchDeferredError
} from '../loomd/wsl-loomd-connection-errors'
import {
  LoomdManagedIdentityError,
  LoomdManagedPairingRejectedError
} from '../../managed-server/lifecycle/loomd-managed-tunnel-identity'
import { LoomdManagedPairingRepairFailedError } from '../../managed-server/lifecycle/loomd-managed-pairing-repair-failure'

/**
 * Liveness keeps reconnecting a running host whose connect failed, so a call that met the failure
 * reads as "not reachable yet" and retries instead of dead-ending its pane. Final: a deferred update,
 * unsupported distro or identity/pairing refusal (they wait on the user) and a no-boot refusal (E9).
 */
export function retryableConnectFailure(distro: string, error: unknown): unknown {
  if (
    error instanceof WslLoomdLaunchDeferredError ||
    error instanceof LoomdHostUnsupportedError ||
    error instanceof WslDistroNotRunningError ||
    // A foreign or unpaired server, or a failed re-pair, needs the user (as on the SSH tunnel path);
    // retrying would run a full deploy per pane until the deadline.
    error instanceof LoomdManagedIdentityError ||
    error instanceof LoomdManagedPairingRejectedError ||
    error instanceof LoomdManagedPairingRepairFailedError
  ) {
    return error
  }
  return notReachableYet(distro, errorMessage(error))
}

/** Liveness is still deciding whether the distro stopped: a pane attaching now retries, never boots. */
export function settlingConnectFailure(distro: string): RemoteRuntimeClientError {
  return notReachableYet(distro, 'it is still settling after its server exited')
}

function notReachableYet(distro: string, reason: string): RemoteRuntimeClientError {
  return new RemoteRuntimeClientError(
    'remote_runtime_unavailable',
    // Why this wording: subscriptions cross IPC as a message, and renderers match this phrase.
    `Could not connect to the remote Loom runtime in ${distro} yet: ${reason}`
  )
}

/** A `.catch` handler that rethrows a connect failure in its retryable-or-final form. */
export function rethrowRetryable(distro: string): (error: unknown) => never {
  return (error) => {
    throw retryableConnectFailure(distro, error)
  }
}
