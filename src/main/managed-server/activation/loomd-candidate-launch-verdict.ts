import { evaluateLoomdActivation, type LoomdActivationVerdict } from './loomd-activation-gate'
import { loomdActivationTransactionRoot } from './loomd-activation-transaction'
import type { LoomdReadinessParse } from '../install/loomd-remote-launch'
import {
  launchLoomdAndAwaitReadiness,
  type LoomdRemoteExecTarget
} from '../install/loomd-remote-runtime-control'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'

type CandidateLaunchTarget = Parameters<typeof launchLoomdAndAwaitReadiness>[0] &
  LoomdRemoteExecTarget & {
    remoteHome: string
    nodePath: string
    userDataDir: string
    bindHost: string
    port: number
  }

/** Rethrow unconfirmed SSH cleanup: it provides no candidate evidence and must never mean rejection. */
export async function launchAndJudgeLoomdSlot(
  options: CandidateLaunchTarget,
  slot: { remoteInstallDir: string; fullVersion: string; buildHash: string }
): Promise<{ verdict: LoomdActivationVerdict; launchError: unknown }> {
  let parsed: LoomdReadinessParse | null = null
  let launchError: unknown
  try {
    parsed = await launchLoomdAndAwaitReadiness(options, {
      remoteInstallDir: slot.remoteInstallDir,
      nodePath: options.nodePath,
      fullVersion: slot.fullVersion,
      userDataDir: options.userDataDir,
      bindHost: options.bindHost,
      port: options.port,
      activationRoot: loomdActivationTransactionRoot(options.host, options.remoteHome)
    })
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    launchError = error
  }
  const verdict = evaluateLoomdActivation(parsed?.state === 'ready' ? parsed.readiness : null, {
    buildHash: slot.buildHash,
    fullVersion: slot.fullVersion
  })
  return { verdict, launchError }
}
