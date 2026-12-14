/** Activate under a durable host fence/journal only after candidate readiness. Recover the incumbent only with safe profile state; retain changed state/snapshot for explicit recovery. */
import { logLoomdActivationOutcome } from '../activation/loomd-activation-outcome-log'
import { join } from 'node:path'
import type { LoomdHostTransport } from './loomd-host-transport'
import type { LoomdUpdateForce } from '../activation/loomd-update-plan'
import { LOOMD_INSTALL_MODEL } from './remote-install-model'
import { computeRemoteInstallDir, readLocalFullVersion } from './remote-versioned-install'
import { readLoomdActivationRecord } from '../activation/loomd-activation-record-store'
import type { LoomdActivationRecord } from '../activation/loomd-activation-record'
import type { LoomdActivationVerdict } from '../activation/loomd-activation-gate'
import type { LoomdTerminalCensus } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { installLoomdBundle } from './loomd-remote-install'
import type { InstallLockWait } from './remote-install-lock'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { LOOMD_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/loomd-distribution/loomd-profile-preflight'
import { materializeLoomdArtifact } from '../../loomd/artifact-slots/loomd-artifact-materializer'
import { readLoomdBundleTarget } from './loomd-deployment-target'
import { resolveLoomdRuntimeTarget } from '../lifecycle/loomd-runtime-target'
import {
  loomdNodeRuntimeInstallOptions,
  type NodeRuntimeDownloadBudget
} from './loomd-node-runtime-install-options'
import {
  loomdActivationFenceExists,
  resolveLoomdActivationReadinessTimeout,
  withLoomdActivationLock
} from '../activation/loomd-activation-lock'
import { activateInstalledLoomd } from '../activation/loomd-installed-activation'
import { loomdActivationFenceRefusal } from '../activation/loomd-activation-fence-hold'

export type LoomdDeployOptions = {
  conn: LoomdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  /** An already assembled bundle; otherwise materialize the packaged template for this host. */
  localLoomdDir?: string
  /** The bundle's runtime target; read from `localLoomdDir` or probed when absent. */
  target?: NodeRuntimeTarget
  /** Where the pinned runtime archive is cached; defaults beside the loomd artifact cache. */
  runtimeCacheRoot?: string
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  /** Caller supplies a protocol-aware census; unanswered host evidence must never become zero live terminals. */
  census: LoomdTerminalCensus
  /** Bind census to its incumbent record; a changed locked record makes earlier counts unverifiable. */
  censusRecord?: LoomdActivationRecord
  /** WSL only: the record and fence this connect read moments ago; skips the same pre-upload reads. */
  preRead?: { record: LoomdActivationRecord; fenceOpen: boolean }
  /** WSL only: a same-version deploy skips its fence; the caller's wake re-checks under its own. */
  sameVersionFencedByCaller?: boolean
  /** Recount under fence just before stopping the same incumbent; uploads may outdate initial counts and failures stay unverifiable. */
  recountCensus: () => Promise<LoomdTerminalCensus>
  /** Best-effort reopen when incumbent keeps serving; admission also expires server-side. */
  releaseIncumbentAdmission: () => Promise<void>
  force?: LoomdUpdateForce
  /** The Loom app version activating, recorded so an older client never downgrades the host. */
  appVersion?: string
  /** Reapply version policy under lock because peer activation/stop may land during upload. */
  admitRecord?: (record: LoomdActivationRecord, candidateVersion: string) => string | null
  readinessTimeoutMs?: number
  /** WSL only; SSH hosts always re-hash the runtime (see `installLoomdBundle`). */
  recordedNodeRuntimeProbe?: boolean
  /** WSL only: bounded Node runtime downloads; SSH keeps the default timing. */
  nodeRuntimeDownload?: NodeRuntimeDownloadBudget
  /** WSL only: the host is a distro on this machine (see `installLoomdBundle`). */
  localWslHost?: boolean
  /** Another install holds this version's lock; lets the UI say what the connect waits for. */
  onInstallLockWait?: (wait: InstallLockWait | null) => void
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  signal?: AbortSignal
}

export type LoomdDeployResult =
  | { outcome: 'installed-and-activated'; fullVersion: string; verdict: LoomdActivationVerdict }
  | { outcome: 'already-active'; fullVersion: string }
  | {
      outcome: 'installed-not-activated'
      fullVersion: string
      code: string
      reason: string
      /** The candidate's own preflight or launch check failed; a deferral never sets this. */
      startCheckFailed?: true
      /** This deploy uploaded the slot rather than finding it already installed. */
      freshlyInstalled?: true
      /** Full force may pass this uncounted-census deferral once the candidate proves no daemon. */
      forceable?: true
    }

export async function deployLoomd(
  input: LoomdDeployOptions,
  retryClearedFence = true
): Promise<LoomdDeployResult> {
  const target =
    input.target ??
    (input.localLoomdDir
      ? readLoomdBundleTarget(input.localLoomdDir)
      : await resolveLoomdRuntimeTarget(input))
  const runtimeCacheRoot =
    input.runtimeCacheRoot ?? join(getAppEnvironment().getPath('userData'), 'loomd-artifacts')
  const options = {
    ...input,
    target,
    readinessTimeoutMs: resolveLoomdActivationReadinessTimeout(
      input.readinessTimeoutMs,
      LOOMD_STARTUP_READINESS_TIMEOUT_MS
    ),
    ...loomdNodeRuntimeInstallOptions(target, runtimeCacheRoot, input),
    localLoomdDir:
      input.localLoomdDir ?? (await materializeLoomdArtifact(target, { signal: input.signal }))
  }
  const fullVersion = readLocalFullVersion(options.localLoomdDir)
  const remoteDir = computeRemoteInstallDir(LOOMD_INSTALL_MODEL, options.remoteHome, fullVersion)
  const held = async (): Promise<LoomdDeployResult> => {
    const { cleared, ...refusal } = await loomdActivationFenceRefusal(options, 'update')
    // Retry one cleared abandoned fence; repeated abandonment must surface to the caller.
    if (cleared && retryClearedFence) {
      return deployLoomd(
        {
          ...input,
          preRead: undefined,
          sameVersionFencedByCaller: undefined,
          target,
          localLoomdDir: options.localLoomdDir
        },
        false
      )
    }
    return { outcome: 'installed-not-activated', fullVersion, ...refusal }
  }
  // Refuse before upload, then re-read both admission inputs under fence.
  const preUploadRecord = options.preRead?.record ?? (await readLoomdActivationRecord(options))
  const censusRecord = options.censusRecord ?? preUploadRecord
  // An unanswered probe only skips this shortcut; lock acquisition still arbitrates.
  if (
    !options.preRead?.fenceOpen &&
    (await loomdActivationFenceExists(options).catch(() => false))
  ) {
    return held()
  }

  const installed = await installLoomdBundle(options, fullVersion, remoteDir)
  if (options.sameVersionFencedByCaller && preUploadRecord.active === fullVersion) {
    return { outcome: 'already-active', fullVersion }
  }

  const result = await logLoomdActivationOutcome(
    `update to ${fullVersion}`,
    () =>
      withLoomdActivationLock(
        options,
        (lock) =>
          activateInstalledLoomd({ ...options, censusRecord }, fullVersion, remoteDir, lock),
        held
      ),
    ['installed-and-activated', 'already-active']
  )
  return installed === 'uploaded' && result.outcome === 'installed-not-activated'
    ? { ...result, freshlyInstalled: true }
    : result
}
