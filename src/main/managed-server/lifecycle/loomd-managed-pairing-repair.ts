// Repair over trusted host access, but accept only offers matching the desktop's pinned server key.
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import { errorMessage } from '../../../shared/errors/error-message'
import { getManagedLoomdFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-loomd-ssh-owner'
import { refreshManagedLoomdPairing } from '../../../shared/remote-runtime/host-store/runtime-environment-managed-loomd-store'
import { assertRuntimeEnvironmentNotReconciling } from '../../../shared/remote-runtime/host-catalog/runtime-environment-reconciliation-record'
import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  getLoomdSshDeployment,
  getPreferredPairingOffer,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { LoomdHostTarget, LoomdHostTransport } from '../install/loomd-host-transport'
import { tunneledLoomdPairingCode } from './loomd-tunneled-pairing'
import {
  getSshConnectionManager,
  getSshTargetRegistryStore
} from '../../ssh/targets/ssh-target-registry'
import { readActiveManagedLoomdReadiness } from './loomd-managed-bound-port'
import { LoomdManagedIdentityError } from './loomd-managed-tunnel-identity'
import { LoomdManagedPairingRepairFailedError } from './loomd-managed-pairing-repair-failure'
import { notifyManagedLoomdPairingRepaired } from './loomd-managed-pairing-repaired-listener'
import { ManagedLoomdEventWindow } from './loomd-managed-event-window'

// Cap servers that keep refusing fresh pairing offers to avoid endless repair.
export const MAX_PAIRING_REPAIRS_PER_WINDOW = 3
export const PAIRING_REPAIR_WINDOW_MS = 10 * 60_000
// Briefly cache failures so reconnecting panes do not each reread the host.
export const PAIRING_REPAIR_FAILURE_HOLD_MS = 15_000

type ManagedLoomdHostAccess = { target: LoomdHostTarget; connection: LoomdHostTransport }

export type ManagedLoomdPairingRepairDeps<
  Access extends ManagedLoomdHostAccess = ManagedLoomdHostAccess
> = {
  resolve: (environmentId: string) => KnownRuntimeEnvironment | Promise<KnownRuntimeEnvironment>
  connect: (environment: KnownRuntimeEnvironment) => Promise<Access>
  readReadiness: (input: Access) => Promise<ServeReadiness | null>
  /** Override ports for bridges; SSH uses deployment ports by default. */
  ports?: (
    environment: KnownRuntimeEnvironment
  ) =>
    | { localPort: number; remotePort: number }
    | null
    | Promise<{ localPort: number; remotePort: number } | null>
  refresh: (
    environmentId: string,
    pairingCode: string
  ) => KnownRuntimeEnvironment | Promise<KnownRuntimeEnvironment>
  /** Retire transports using the refused token once per repair. */
  repaired: (environmentId: string) => void | Promise<void>
  now: () => number
}

export function liveManagedLoomdPairingRepairDeps(
  userDataPath: string
): ManagedLoomdPairingRepairDeps {
  return {
    resolve: async (environmentId) => await resolveEnvironment(userDataPath, environmentId),
    connect: connectManagedLoomdHost,
    readReadiness: readActiveManagedLoomdReadiness,
    refresh: async (environmentId, pairingCode) =>
      await refreshManagedLoomdPairing(userDataPath, environmentId, pairingCode),
    repaired: notifyManagedLoomdPairingRepaired,
    now: Date.now
  }
}

async function connectManagedLoomdHost(environment: KnownRuntimeEnvironment) {
  const deployment = getLoomdSshDeployment(environment)
  const store = getSshTargetRegistryStore()
  const connections = getSshConnectionManager()
  if (!deployment || !store || !connections) {
    throw new Error('SSH is unavailable on this client')
  }
  const target = store.getTarget(deployment.sshTargetId)
  if (
    !target ||
    target.generation !== deployment.sshTargetGeneration ||
    getManagedLoomdFenceEnvironmentId(target) !== environment.id
  ) {
    throw new Error('the SSH registration for this server was removed or re-created')
  }
  return { target, connection: await connections.connect(target) }
}

/** Refusal revisions prevent repeating repairs already stored by another attempt. */
export function pairingRevisionOf(environment: KnownRuntimeEnvironment): number {
  return environment.pairingRevision ?? environment.createdAt
}

type StandingFailure = { error: Error; revision: number; until: number }

/** Coalesce and cap repairs per environment; refusals of older revisions reuse the stored pairing. */
export class ManagedLoomdPairingRepairs<
  Access extends ManagedLoomdHostAccess = ManagedLoomdHostAccess
> {
  private readonly inFlight = new Map<string, Promise<KnownRuntimeEnvironment>>()
  private readonly attempts: ManagedLoomdEventWindow
  private readonly standing = new Map<string, StandingFailure>()
  // In-flight repairs must not undo an explicit user reset.
  private readonly resets = new Map<string, number>()

  constructor(private readonly deps: ManagedLoomdPairingRepairDeps<Access>) {
    this.attempts = new ManagedLoomdEventWindow(PAIRING_REPAIR_WINDOW_MS, () => deps.now())
  }

  /** Check before building to avoid SSH, forwarding and handshake work for a known refusal. */
  standingFailure(environmentId: string, revision: number): Error | null {
    const failure = this.standing.get(environmentId)
    return failure && failure.revision === revision && this.deps.now() < failure.until
      ? failure.error
      : null
  }

  repair(environmentId: string, refusedRevision: number): Promise<KnownRuntimeEnvironment> {
    const pending = this.inFlight.get(environmentId)
    if (pending) {
      return pending
    }
    const operation = this.run(environmentId, refusedRevision).finally(() => {
      this.inFlight.delete(environmentId)
    })
    this.inFlight.set(environmentId, operation)
    return operation
  }

  /** Charge refusal to the attempted revision; newer untried pairings must remain eligible. */
  recordRefusedAfterRepair(environmentId: string, repairedRevision: number, epoch: number): Error {
    return this.stand(
      environmentId,
      repairedRevision,
      epoch,
      new LoomdManagedPairingRepairFailedError('the server refused the new pairing too')
    )
  }

  /** Hold a refusal no repair can clear (another server key) so callers stop instead of rebuilding. */
  recordStandingRefusal(
    environmentId: string,
    revision: number,
    epoch: number,
    error: Error
  ): Error {
    return this.stand(environmentId, revision, epoch, error)
  }

  /** Explicit connects clear both cached failure and attempt cap. */
  forgetFailures(environmentId: string): void {
    this.standing.delete(environmentId)
    this.attempts.forget(environmentId)
    this.resets.set(environmentId, this.resetsOf(environmentId) + 1)
  }

  private async run(
    environmentId: string,
    refusedRevision: number
  ): Promise<KnownRuntimeEnvironment> {
    const environment = await this.deps.resolve(environmentId)
    if (pairingRevisionOf(environment) !== refusedRevision) {
      return environment
    }
    const epoch = this.resetsOf(environmentId)
    const fail = (error: Error): Error => this.stand(environmentId, refusedRevision, epoch, error)
    const standing = this.standingFailure(environmentId, refusedRevision)
    if (standing) {
      throw standing
    }
    const recent = this.attempts.recent(environmentId)
    if (recent.length >= MAX_PAIRING_REPAIRS_PER_WINDOW) {
      throw fail(capSpentError(recent.length))
    }
    assertRuntimeEnvironmentNotReconciling(environment)
    const deployment = await (this.deps.ports ?? getLoomdSshDeployment)(environment)
    if (!deployment) {
      throw new LoomdManagedPairingRepairFailedError('this server has no managed deployment')
    }
    // Losing host contact proves nothing about pairing; count only completed reads.
    const readiness = await this.deps.readReadiness(await this.deps.connect(environment))
    // Updates may store new pairings during SSH reads; recheck before synchronous validation/write.
    const current = await this.deps.resolve(environmentId)
    if (pairingRevisionOf(current) !== refusedRevision) {
      return current
    }
    if (this.resetsOf(environmentId) === epoch) {
      this.attempts.record(environmentId)
    }
    const pairingCode = publishedPairingCode(readiness, deployment.localPort, fail)
    const offer = parsePairingCode(pairingCode)
    const pinned = getPreferredPairingOffer(environment)
    // Host access alone cannot authorize a different server key. Never call this a replaced server:
    // the refusal that led here was sealed by the pinned key, so a server holding it just answered.
    if (!offer || offer.publicKeyB64 !== pinned.publicKeyB64) {
      throw fail(
        LoomdManagedIdentityError.foreignPort(
          deployment.remotePort,
          "the host's server now publishes a different host key than the one this desktop pinned",
          // Only a readable, different key is proof; an unparseable offer may be half written.
          Boolean(offer)
        )
      )
    }
    if (offer.deviceToken === pinned.deviceToken) {
      throw fail(
        new LoomdManagedPairingRepairFailedError(
          'the server still offers the pairing it refused; restarting it on the host issues a new one'
        )
      )
    }
    let repaired: KnownRuntimeEnvironment
    try {
      repaired = await this.deps.refresh(environmentId, pairingCode)
    } catch (error) {
      throw fail(new LoomdManagedPairingRepairFailedError(errorMessage(error)))
    }
    this.standing.delete(environmentId)
    await this.deps.repaired(environmentId)
    return repaired
  }

  /** Prevent pre-Connect failures from surviving the user's reset. */
  resetEpoch(environmentId: string): number {
    return this.resetsOf(environmentId)
  }

  private resetsOf(environmentId: string): number {
    return this.resets.get(environmentId) ?? 0
  }

  /** Hold capped failures until the repair window reopens. */
  private stand(environmentId: string, revision: number, epoch: number, error: Error): Error {
    if (this.resetsOf(environmentId) !== epoch) {
      return error
    }
    const recent = this.attempts.recent(environmentId)
    const capSpent = recent.length >= MAX_PAIRING_REPAIRS_PER_WINDOW
    this.standing.set(environmentId, {
      // Later callers need the cap reason until repair becomes possible again.
      error:
        capSpent && error instanceof LoomdManagedPairingRepairFailedError
          ? capSpentError(recent.length)
          : error,
      revision,
      until: capSpent
        ? recent[0] + PAIRING_REPAIR_WINDOW_MS
        : this.deps.now() + PAIRING_REPAIR_FAILURE_HOLD_MS
    })
    return error
  }
}

export type ManagedLoomdPairingGate = Pick<
  ManagedLoomdPairingRepairs,
  | 'standingFailure'
  | 'repair'
  | 'recordRefusedAfterRepair'
  | 'recordStandingRefusal'
  | 'resetEpoch'
  | 'forgetFailures'
>

function capSpentError(attempts: number): Error {
  return new LoomdManagedPairingRepairFailedError(
    `it tried ${attempts} times in ${PAIRING_REPAIR_WINDOW_MS / 60_000} minutes ` +
      'without the server accepting a pairing'
  )
}

function publishedPairingCode(
  readiness: ServeReadiness | null,
  localPort: number,
  fail: (error: Error) => Error
): string {
  if (!readiness) {
    throw fail(
      new LoomdManagedPairingRepairFailedError(
        "the server hasn't published a pairing Loom can read"
      )
    )
  }
  if (!readiness.pairing.available) {
    throw fail(
      new LoomdManagedPairingRepairFailedError(
        `the server isn't offering a pairing (${readiness.pairing.guidance})`
      )
    )
  }
  try {
    return tunneledLoomdPairingCode(readiness, localPort)
  } catch (error) {
    throw fail(new LoomdManagedPairingRepairFailedError(errorMessage(error)))
  }
}
