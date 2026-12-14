import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  isLoomdUncountedTerminalsDeferral,
  LOOMD_UPDATE_TERMINALS_RUNNING_CODE
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import {
  getLoomdSshDeployment,
  type KnownRuntimeEnvironment,
  type LoomdSshDeploymentLink
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { getManagedLoomdFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-loomd-ssh-owner'
import type { ServeReadiness } from '../../server/serve-readiness'
import { computeLocalLoomdBuildHash } from '../install/loomd-local-build-hash'

import type { LoomdHostTarget } from '../install/loomd-host-transport'
import type { LoomdActivationRecord } from '../activation/loomd-activation-record'
import {
  admitConfirmedIncumbent,
  admitLoomdRecordForIntent,
  type LoomdUpdateIntent
} from './loomd-managed-update-decision'
import {
  type LoomdTerminalCensus,
  UNVERIFIABLE_LOOMD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import { probeActiveLoomdReadiness } from '../activation/loomd-active-readiness'
import { resolveLoomdRemoteContext, type LoomdRemoteContext } from '../install/loomd-remote-context'
import { LOOMD_INSTALL_MODEL } from '../install/remote-install-model'
import { computeRemoteInstallDir } from '../install/remote-versioned-install'
import {
  getSshConnectionManager,
  getSshTargetRegistryStore
} from '../../ssh/targets/ssh-target-registry'

const LOOMD_BIND_HOST = '127.0.0.1'

// Pinned slots must fail on absent markers rather than silently use host Node.
const MANAGED_LOOMD_LEGACY_NODE_PATH = ''

export function requireManagedLoomdInfrastructure() {
  const targetStore = requireManagedLoomdTargetStore()
  const connectionManager = getSshConnectionManager()
  if (!connectionManager) {
    throw new Error('SSH is unavailable on this client; this host’s Loom server is unverifiable.')
  }
  return { connectionManager, targetStore, claims: targetStore.getLoomdRuntimeClaims() }
}

export function requireManagedLoomdTargetStore() {
  const targetStore = getSshTargetRegistryStore()
  if (!targetStore) {
    throw new Error('SSH target state is unavailable; this host’s Loom server is unverifiable.')
  }
  return targetStore
}

export const WSL_HOST_SERVER_ACTION_MESSAGE =
  'Loom runs this server in a WSL distro for you. To stop it, remove the WSL host in Loom; to remove the host without contacting its distro, run `loom environment forget --environment <name> --yes`.'

export async function requireManagedLoomdEnvironment(
  userDataPath: string,
  selector: string
): Promise<{ environment: KnownRuntimeEnvironment; deployment: LoomdSshDeploymentLink }> {
  const environment = await resolveEnvironment(userDataPath, selector)
  const deployment = getLoomdSshDeployment(environment)
  // #49180: a WSL host's server is stopped by removing the host, not by these SSH actions.
  if (environment.loomdDeployment?.kind === 'wsl') {
    throw new Error(WSL_HOST_SERVER_ACTION_MESSAGE)
  }
  if (!deployment || environment.connectionDependency !== 'ssh-tunnel') {
    throw new Error('This server is not managed through an loomd SSH deployment.')
  }
  return { environment, deployment }
}

export async function resolveLinkedLoomdContext(
  environment: KnownRuntimeEnvironment,
  deployment: LoomdSshDeploymentLink,
  signal?: AbortSignal
): Promise<LoomdRemoteContext> {
  const { connectionManager, targetStore } = requireManagedLoomdInfrastructure()
  const target = targetStore.getTarget(deployment.sshTargetId)
  if (
    !target ||
    target.generation !== deployment.sshTargetGeneration ||
    getManagedLoomdFenceEnvironmentId(target) !== environment.id
  ) {
    throw new Error('The SSH registration for this host’s Loom server is no longer valid.')
  }
  const connection = await connectionManager.connect(target)
  return resolveLoomdRemoteContext(target, connection, signal)
}

export function managedLoomdSlot(
  context: LoomdRemoteContext<LoomdHostTarget>,
  port: number,
  signal?: AbortSignal
) {
  return {
    conn: context.connection,
    host: context.host,
    remoteHome: context.remoteHome,
    nodePath: MANAGED_LOOMD_LEGACY_NODE_PATH,
    userDataDir: context.userDataDir,
    bindHost: LOOMD_BIND_HOST,
    port,
    signal
  }
}

export function managedLoomdInstallDir(
  context: LoomdRemoteContext<LoomdHostTarget>,
  version: string
): string {
  return computeRemoteInstallDir(
    LOOMD_INSTALL_MODEL,
    context.remoteHome,
    version,
    context.host.pathFlavor
  )
}

/** Accept readiness only from the build this client holds. */
export function probeManagedLoomdReadiness(
  context: LoomdRemoteContext<LoomdHostTarget>,
  localLoomdDir: string,
  fullVersion: string,
  signal?: AbortSignal
): Promise<ServeReadiness> {
  return probeActiveLoomdReadiness(
    {
      conn: context.connection,
      host: context.host,
      remoteInstallDir: managedLoomdInstallDir(context, fullVersion),
      signal
    },
    { buildHash: computeLocalLoomdBuildHash(localLoomdDir), fullVersion }
  )
}

export function managedLoomdDeployPolicy(
  context: Pick<LoomdRemoteContext<LoomdHostTarget>, 'activationRecord'>,
  appVersion: string,
  intent: LoomdUpdateIntent,
  /** Update anyway's confirmed incumbent: a build activated since then is refused. */
  confirmed?: { incumbentVersion: string | null }
): {
  census: LoomdTerminalCensus
  recountCensus: () => Promise<LoomdTerminalCensus>
  releaseIncumbentAdmission: () => Promise<void>
  censusRecord: LoomdActivationRecord
  admitRecord: (record: LoomdActivationRecord, candidateVersion: string) => string | null
} {
  // Only the active daemon can count sessions; guessing zero risks restarting live terminals.
  const census: LoomdTerminalCensus = context.activationRecord.active
    ? UNVERIFIABLE_LOOMD_TERMINAL_CENSUS
    : { liveSessions: 0, startedSinceActivation: 0, daemonProtocolVersion: null }
  return {
    census,
    recountCensus: async () => census,
    releaseIncumbentAdmission: async () => {},
    censusRecord: context.activationRecord,
    // Only the fenced read can reject newer migrated state or rolled-back builds on this unlinked path.
    admitRecord: confirmed
      ? admitConfirmedIncumbent(
          admitLoomdRecordForIntent(intent, appVersion),
          confirmed.incumbentVersion
        )
      : admitLoomdRecordForIntent(intent, appVersion)
  }
}

// Force can override live terminal counts, and an answered uncounted census once the planner proves no daemon is running.
export function isForceableLoomdDeferral(deferral: { code: string; forceable?: true }): boolean {
  return (
    deferral.code === LOOMD_UPDATE_TERMINALS_RUNNING_CODE ||
    (deferral.forceable === true && isLoomdUncountedTerminalsDeferral(deferral.code))
  )
}
