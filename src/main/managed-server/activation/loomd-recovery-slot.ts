/** Only positive host evidence proves slot exit. Unanswered probes stay unverifiable and never authorize starting a second slot. */
import type { ServeReadiness } from '../../server/serve-readiness'
import type { LoomdActivationExpectation } from './loomd-activation-gate'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import { LOOMD_INSTALL_MODEL } from '../install/remote-install-model'
import { computeRemoteInstallDir } from '../install/remote-versioned-install'
import { readRemoteLoomdBuildHash } from '../install/loomd-remote-build-hash'
import {
  launchLoomdSlotAndAwaitReadiness,
  LoomdActiveReadinessError,
  LoomdLaunchReadinessError,
  probeActiveLoomdReadiness
} from './loomd-active-readiness'
import {
  loomdLivenessProbeCommand,
  loomdLivenessProvenExited,
  parseLoomdLiveness,
  type LoomdLiveness
} from '../install/loomd-remote-launch'
import {
  parseLoomdStopOutcome,
  stopLoomdCommand,
  type LoomdStopOutcome
} from '../install/loomd-remote-process-control'
import {
  execLoomdRemote,
  type LoomdRemoteExecTarget
} from '../install/loomd-remote-runtime-control'
import { loomdActivationTransactionRoot } from './loomd-activation-transaction'
import { heldDataRootOwnerFromLoomdLog } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-startup-failure'
import {
  initialLoomdActivationAdmissionCommand,
  parseInitialLoomdActivationAdmission,
  type LoomdInitialActivationAdmission
} from './loomd-initial-activation-admission'

export const LOOMD_SLOT_STOP_WAIT_SECONDS = 20

export type LoomdSlotOptions = LoomdRemoteExecTarget & {
  remoteHome: string
  /** Host Node for legacy slots only; a slot's own runtime marker wins. */
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  readinessTimeoutMs?: number
  sleep?: (ms: number) => Promise<void>
}

export type LoomdSlotIdentity = { version: string; remoteDir: string; buildHash: string }

function expectation(identity: LoomdSlotIdentity): LoomdActivationExpectation {
  return { buildHash: identity.buildHash, fullVersion: identity.version }
}

export function loomdSlotDir(options: LoomdSlotOptions, version: string): string {
  return computeRemoteInstallDir(LOOMD_INSTALL_MODEL, options.remoteHome, version)
}

/** Hash installed bytes so readiness must prove the same build. */
export async function resolveLoomdSlotIdentity(
  options: LoomdSlotOptions,
  version: string
): Promise<LoomdSlotIdentity> {
  const remoteDir = loomdSlotDir(options, version)
  return { version, remoteDir, buildHash: await readRemoteLoomdBuildHash(options, remoteDir) }
}

export async function launchLoomdSlot(
  options: LoomdSlotOptions,
  identity: LoomdSlotIdentity
): Promise<ServeReadiness> {
  try {
    return await launchLoomdSlotAndAwaitReadiness(
      options,
      {
        remoteInstallDir: identity.remoteDir,
        nodePath: options.nodePath,
        fullVersion: identity.version,
        userDataDir: options.userDataDir,
        bindHost: options.bindHost,
        port: options.port,
        // Every SSH launch is client-managed, so every one may idle out and be woken on connect.
        activationRoot: loomdActivationTransactionRoot(options.host, options.remoteHome)
      },
      expectation(identity)
    )
  } catch (error) {
    throw await withHeldDataRootCode(options, identity, error)
  }
}

/** Proves the slot serves, starting it only on proven exit. */
export async function ensureLoomdSlotServing(
  options: LoomdSlotOptions,
  identity: LoomdSlotIdentity
): Promise<ServeReadiness> {
  const liveness = parseLoomdLiveness(
    await execLoomdRemote(options, loomdLivenessProbeCommand(options.host, identity.remoteDir))
  )
  if (liveness === 'LIVE') {
    return probeActiveLoomdReadiness(
      { ...options, remoteInstallDir: identity.remoteDir },
      expectation(identity)
    )
  }
  if (!loomdLivenessProvenExited(liveness)) {
    throw new LoomdActiveReadinessError(
      'unverifiable',
      `loomd ${identity.version} process state is unverifiable.`
    )
  }
  return await launchLoomdSlot(options, identity)
}

/** loomd refused the data root to a live owner that still holds it, so retrying cannot succeed. Usually one this app didn't start; an orphan of ours is stopped the same way. */
async function withHeldDataRootCode(
  options: LoomdSlotOptions,
  identity: LoomdSlotIdentity,
  error: unknown
): Promise<unknown> {
  if (!(error instanceof LoomdLaunchReadinessError)) {
    return error
  }
  const owner = heldDataRootOwnerFromLoomdLog(error.message)
  if (!owner) {
    return error
  }
  try {
    // loomd.log is append-only, so the refusal may predate this launch; the owner it named must still be live
    // with the same start timestamp so a recycled decimal PID cannot be misattributed.
    const admission = await dataRootOwnerAdmission(options, identity.remoteDir)
    if (admission.decision !== 'defer' || admission.livePid !== owner.pid) {
      return error
    }
    if (owner.startedAt !== null && admission.liveStartedAt !== owner.startedAt) {
      return error
    }
    return new LoomdLaunchReadinessError(error.verdict, error.message, admission.code)
  } catch {
    return error
  }
}

/** `justLaunched` only for a slot this run started; otherwise the readiness PID must agree. */
export async function stopLoomdSlot(
  options: LoomdSlotOptions,
  remoteDir: string,
  justLaunched: boolean
): Promise<LoomdStopOutcome> {
  return parseLoomdStopOutcome(
    await execLoomdRemote(
      options,
      stopLoomdCommand(
        options.host,
        remoteDir,
        justLaunched
          ? { waitSeconds: LOOMD_SLOT_STOP_WAIT_SECONDS, justLaunched: true }
          : { waitSeconds: LOOMD_SLOT_STOP_WAIT_SECONDS, nodePath: options.nodePath }
      )
    )
  )
}

type LoomdSlotQuiescence = 'exited' | 'other-slot-serving'

/** Prove candidate exit before replacing state and rule out another running slot, unless it already serves. Missing PID files prove nothing: SSH may drop after nohup but before $! is recorded, so inspect data-root ownership. */
export async function quiesceInterruptedLoomdSlot(
  options: LoomdSlotOptions,
  /** `null` when nothing was launched, so only `otherSlot` needs ruling out. */
  version: string | null,
  otherSlot: LoomdSlotIdentity | null
): Promise<LoomdSlotQuiescence> {
  const remoteDir = version === null ? null : loomdSlotDir(options, version)
  const stopped =
    remoteDir === null ? 'already-exited' : await stopLoomdSlot(options, remoteDir, false)
  let exited = stopped === 'stopped' || stopped === 'already-exited'
  if ((stopped === 'unknown' || stopped === 'unconfirmed') && remoteDir !== null) {
    // No verified answer, e.g. the slot died before readiness; liveness decides.
    exited = loomdLivenessProvenExited(await slotLiveness(options, remoteDir))
  }
  if (otherSlot) {
    const other = await slotLiveness(options, otherSlot.remoteDir)
    if (other === 'LIVE' && (exited || stopped === 'no-pid')) {
      // The serving slot holds the instance lock, so a PID-less launch cannot own the state.
      await probeActiveLoomdReadiness(
        { ...options, remoteInstallDir: otherSlot.remoteDir },
        expectation(otherSlot)
      )
      return 'other-slot-serving'
    }
    if (!loomdLivenessProvenExited(other)) {
      throw new LoomdActiveReadinessError(
        'unverifiable',
        `loomd ${version ?? 'candidate'} (${stopped}) and ${otherSlot.version} (${other}) cannot both be ` +
          'ruled out as owners of the shared state; it was not replaced.'
      )
    }
  }
  if (!exited && stopped === 'no-pid' && remoteDir !== null) {
    exited = (await dataRootOwnerAdmission(options, remoteDir)).decision === 'proceed'
  }
  if (!exited) {
    throw new LoomdActiveReadinessError(
      'unverifiable',
      `loomd ${version ?? 'candidate'} could not be confirmed stopped (${stopped}); replacing its state would be unsafe.`
    )
  }
  return 'exited'
}

export async function dataRootOwnerAdmission(
  options: LoomdSlotOptions,
  remoteDir: string
): Promise<LoomdInitialActivationAdmission> {
  return parseInitialLoomdActivationAdmission(
    await execLoomdRemote(
      options,
      initialLoomdActivationAdmissionCommand(
        options.host,
        options.userDataDir,
        remoteDir,
        options.nodePath
      )
    )
  )
}

/** A dead `.loomd-pid` can name an older launcher's shell; the data-root owner records must be clear too. */
export async function slotProvenStopped(
  options: LoomdSlotOptions,
  remoteDir: string,
  /** Slots whose runtime may read the owner records when this slot's own runtime is what broke. */
  fallbackRuntimeDirs: readonly string[] = []
): Promise<boolean> {
  if (!loomdLivenessProvenExited(await slotLiveness(options, remoteDir))) {
    return false
  }
  for (const dir of [remoteDir, ...fallbackRuntimeDirs]) {
    const output = await execLoomdRemote(
      options,
      initialLoomdActivationAdmissionCommand(
        options.host,
        options.userDataDir,
        dir,
        options.nodePath
      )
    ).catch((error: unknown) => {
      // A runtime that exits non-zero answered nothing; a dropped SSH command proves nothing either way.
      if (isUnconfirmedSshCommandTermination(error)) {
        throw error
      }
      return ''
    })
    // Any runtime reads the same owner records; only a silent one (it could not start) tries the next.
    if (/^(CLEAR|LIVE |UNVERIFIABLE )/mu.test(output)) {
      return parseInitialLoomdActivationAdmission(output).decision === 'proceed'
    }
  }
  return false
}

export async function slotLiveness(
  options: LoomdSlotOptions,
  remoteDir: string
): Promise<LoomdLiveness> {
  return parseLoomdLiveness(
    await execLoomdRemote(options, loomdLivenessProbeCommand(options.host, remoteDir))
  )
}
