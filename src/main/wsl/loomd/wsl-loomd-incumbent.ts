/** E1: open a temporary bridge for incumbent census before activation. Unproven state is unverifiable, never zero; WSL has no standing deploy tunnel. */
import { pairedRuntimeConnectionFromOffer } from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import type { PairingOffer } from '../../../shared/remote-runtime/pairing/relay-pairing-offer'
import { LOOMD_MANAGED_REMOTE_PORT } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import {
  type LoomdTerminalCensus,
  UNVERIFIABLE_LOOMD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import type { ServeReadiness } from '../../server/serve-readiness'
import { probeActiveLoomdReadiness } from '../../managed-server/activation/loomd-active-readiness'
import { loomdBoundPort } from '../../managed-server/lifecycle/loomd-managed-bound-port'
import { managedLoomdInstallDir } from '../../managed-server/lifecycle/loomd-managed-runtime-context'
import { wakeStoppedManagedLoomd } from '../../managed-server/lifecycle/loomd-managed-wake'
import type { LoomdRemoteContext } from '../../managed-server/install/loomd-remote-context'
import {
  slotProvenStopped,
  type LoomdSlotOptions
} from '../../managed-server/activation/loomd-recovery-slot'
import { errorMessage } from '../../../shared/errors/error-message'
import { readRemoteLoomdBuildHash } from '../../managed-server/install/loomd-remote-build-hash'
import {
  requestLoomdTerminalCensus,
  type LoomdTerminalCensusRequestOptions
} from '../../managed-server/lifecycle/loomd-terminal-census-client'
import { updateTerminalCounts } from '../../managed-server/activation/loomd-fenced-stop'
import { tunneledLoomdPairingCode } from '../../managed-server/lifecycle/loomd-tunneled-pairing'
import type { StartedPortForward } from '../../ssh/port-forwarding/ssh-port-forward-provider'
import type { LoomdHostTransport } from '../../managed-server/install/loomd-host-transport'
import type { WslLoomdHostTarget } from './wsl-loomd-host-target'
import { listenWslLoomdStdioBridge } from './wsl-loomd-stdio-bridge'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'

export type WslLoomdIncumbent = {
  census: LoomdTerminalCensus
  /** The incumbent's proven readiness; null when it could not be started or proven. */
  readiness: ServeReadiness | null
  /** Recount without wake and close terminal admission before activation stops the incumbent; unreadable never means zero. */
  recount: (admissionFenceId?: string) => Promise<LoomdTerminalCensus>
  /** Reopens the admission `recount` closed, when the incumbent keeps running. */
  releaseAdmission: (admissionFenceId?: string) => Promise<void>
}

type IncumbentArgs = {
  context: LoomdRemoteContext<WslLoomdHostTarget>
  slot: LoomdSlotOptions
  /** This desktop's enrolled pairing; null before its first pairing. */
  paired?: PairingOffer | null
  /** The staged candidate, whose runtime can read owner records if the incumbent's broke (#52171). */
  candidateVersion?: string
}

const UNREADABLE: WslLoomdIncumbent = {
  census: UNVERIFIABLE_LOOMD_TERMINAL_CENSUS,
  readiness: null,
  recount: async () => UNVERIFIABLE_LOOMD_TERMINAL_CENSUS,
  releaseAdmission: async () => {}
}

/** An incumbent never woken has no daemon to ask; say which check stopped it, not that the daemon was silent. */
function unreadableBecause(because: string): WslLoomdIncumbent {
  const census = {
    ...UNVERIFIABLE_LOOMD_TERMINAL_CENSUS,
    unansweredBecause: because
  }
  return { ...UNREADABLE, census, recount: async () => census }
}

function wakeBlockedReason(
  wake: Awaited<ReturnType<typeof wakeStoppedManagedLoomd>>,
  version: string
): string | null {
  if (wake.outcome === 'unverifiable') {
    return (
      `Loom could not tell whether loomd ${version} is still running on the host: its PID ` +
      'check was inconclusive, or another process still runs that build.'
    )
  }
  if (wake.outcome === 'fenced') {
    return 'Another launch or update holds the activation lock on the host.'
  }
  return wake.outcome === 'recovery-refused' ? wake.reason : null
}

export type WslLoomdIncumbentDependencies = {
  wake: typeof wakeStoppedManagedLoomd
  probe: typeof probeActiveLoomdReadiness
  readBuildHash: typeof readRemoteLoomdBuildHash
  listen: (
    transport: LoomdHostTransport,
    remotePort: number,
    target: WslLoomdHostTarget
  ) => Promise<StartedPortForward>
  census: typeof requestLoomdTerminalCensus
  provenStopped: typeof slotProvenStopped
}

const DEFAULT_DEPENDENCIES: WslLoomdIncumbentDependencies = {
  wake: wakeStoppedManagedLoomd,
  probe: probeActiveLoomdReadiness,
  readBuildHash: readRemoteLoomdBuildHash,
  listen: (transport, remotePort, target) =>
    listenWslLoomdStdioBridge(transport, {
      environmentId: target.id,
      distro: target.distro,
      remotePort,
      localPort: 0,
      label: `Loom server in WSL: ${target.label} (update check)`
    }),
  census: requestLoomdTerminalCensus,
  provenStopped: slotProvenStopped
}

/** Wake reboot/idle-stopped incumbent, census its daemon, then close the temporary bridge before returning. */
export async function readWslLoomdIncumbent(
  args: IncumbentArgs,
  dependencies: WslLoomdIncumbentDependencies = DEFAULT_DEPENDENCIES
): Promise<WslLoomdIncumbent> {
  const record = args.context.activationRecord
  const activatedAt = record.activatedAt ? Date.parse(record.activatedAt) : Number.NaN
  if (!record.active || !Number.isFinite(activatedAt) || activatedAt < 0) {
    return UNREADABLE
  }
  let readiness: ServeReadiness
  try {
    const wake = await dependencies.wake(args.slot)
    if (wake.outcome === 'started') {
      readiness = wake.readiness
    } else if (wake.outcome === 'serving') {
      const remoteInstallDir = managedLoomdInstallDir(args.context, record.active)
      readiness = await dependencies.probe(
        { ...args.slot, remoteInstallDir },
        {
          buildHash: await dependencies.readBuildHash(args.slot, remoteInstallDir),
          fullVersion: record.active
        }
      )
    } else {
      const because = wakeBlockedReason(wake, record.active)
      return because ? unreadableBecause(because) : UNREADABLE
    }
  } catch (error) {
    return await stoppedIncumbent(args, record.active, error, dependencies)
  }
  const counts = updateTerminalCounts((options) =>
    countIncumbentTerminals(args, readiness, activatedAt, dependencies, options)
  )
  return {
    census: await counts.countFirst(),
    readiness,
    recount: counts.recountCensus,
    releaseAdmission: counts.releaseIncumbentAdmission
  }
}

/** A failed wake may leave the incumbent proven dead (#52171); then only daemons, which the candidate probes, can hold terminals. */
async function stoppedIncumbent(
  args: IncumbentArgs,
  version: string,
  error: unknown,
  dependencies: WslLoomdIncumbentDependencies
): Promise<WslLoomdIncumbent> {
  const remoteDir = managedLoomdInstallDir(args.context, version)
  // A live data-root owner (e.g. loomd_instance_lock_held) means the incumbent survived its PID record.
  const fallback = args.candidateVersion
    ? [managedLoomdInstallDir(args.context, args.candidateVersion)]
    : []
  const provenStopped = (): Promise<boolean> =>
    dependencies.provenStopped(args.slot, remoteDir, fallback)
  try {
    if (!(await provenStopped())) {
      return UNREADABLE
    }
  } catch {
    return UNREADABLE
  }
  const census: LoomdTerminalCensus = {
    ...UNVERIFIABLE_LOOMD_TERMINAL_CENSUS,
    inProcessSessions: 0,
    incumbentStopped: true,
    unansweredBecause: `loomd ${version} is not running and could not be started: ${launchFailureSummary(error)}`
  }
  return {
    census,
    readiness: null,
    // The activation recounts under its fence; another client may have started the slot since.
    recount: async () =>
      (await provenStopped().catch(() => false)) ? census : UNVERIFIABLE_LOOMD_TERMINAL_CENSUS,
    releaseAdmission: async () => {}
  }
}

const LAUNCH_FAILURE_SUMMARY_MAX_CHARS = 240

/** The deferral reason reaches the UI; keep the first line, never the appended loomd.log tail. */
export function launchFailureSummary(error: unknown): string {
  const first = errorMessage(error).split(/\r?\n/u)[0]?.trim() ?? ''
  return first.length > LAUNCH_FAILURE_SUMMARY_MAX_CHARS
    ? `${sliceAtCodeUnitLimit(first, LAUNCH_FAILURE_SUMMARY_MAX_CHARS - 1)}…`
    : first
}

async function countIncumbentTerminals(
  args: IncumbentArgs,
  readiness: ServeReadiness,
  activatedAt: number,
  dependencies: WslLoomdIncumbentDependencies,
  options: LoomdTerminalCensusRequestOptions
): Promise<LoomdTerminalCensus> {
  let forward: StartedPortForward | null = null
  try {
    forward = await dependencies.listen(
      args.slot.conn,
      loomdBoundPort(readiness) ?? LOOMD_MANAGED_REMOTE_PORT,
      args.context.target
    )
    // Use enrolled grants; startup offers would enroll a fresh device on every census.
    const offer = parsePairingCode(
      tunneledLoomdPairingCode(readiness, forward.entry.localPort, args.paired)
    )
    if (!offer) {
      return UNVERIFIABLE_LOOMD_TERMINAL_CENSUS
    }
    return await dependencies.census(
      pairedRuntimeConnectionFromOffer(offer),
      activatedAt,
      undefined,
      options
    )
  } catch {
    return UNVERIFIABLE_LOOMD_TERMINAL_CENSUS
  } finally {
    await forward?.close().catch(() => {})
  }
}
