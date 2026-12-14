import { evaluateLoomdActivation, type LoomdActivationExpectation } from './loomd-activation-gate'
import {
  loomdLivenessProbeCommand,
  parseLoomdLiveness,
  type LoomdLaunchSpec,
  type LoomdReadinessParse
} from '../install/loomd-remote-launch'
import {
  execLoomdRemote,
  launchLoomdAndAwaitReadiness,
  type LoomdRemoteExecTarget
} from '../install/loomd-remote-runtime-control'
import {
  parseLoomdReadinessWaitOutput,
  readLoomdReadinessNowCommand
} from '../install/loomd-remote-readiness-wait'
import type { ServeReadiness } from '../../server/serve-readiness'
import { withLoomdLogTail } from '../install/loomd-remote-log-tail'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

type LoomdReadinessFailureVerdict = 'exited' | 'unverifiable' | 'rejected'

export class LoomdActiveReadinessError extends Error {
  constructor(
    readonly verdict: LoomdReadinessFailureVerdict,
    message: string
  ) {
    super(message)
    this.name = 'LoomdActiveReadinessError'
  }
}

/** A launched loomd that did not publish acceptable readiness; inspection failures stay the base error. */
export class LoomdLaunchReadinessError extends LoomdActiveReadinessError {
  constructor(
    verdict: LoomdReadinessFailureVerdict,
    message: string,
    /** A setup deferral code, when the host proved why the launch failed. */
    readonly code?: string
  ) {
    super(verdict, message)
    this.name = 'LoomdLaunchReadinessError'
  }
}

function gatedReadiness(
  parsed: LoomdReadinessParse,
  expectation: LoomdActivationExpectation,
  label: string
): ServeReadiness {
  const readiness = parsed.state === 'ready' ? parsed.readiness : null
  const verdict = evaluateLoomdActivation(readiness, expectation)
  if (verdict.decision === 'reject') {
    throw new LoomdActiveReadinessError(
      'rejected',
      `${label} failed its readiness check: ${verdict.reason}`
    )
  }
  if (!readiness) {
    throw new LoomdActiveReadinessError(
      'rejected',
      `${label} passed activation without a readiness payload.`
    )
  }
  const coverage = loomdDaemonCoverageRefusal(readiness)
  if (coverage) {
    throw new LoomdActiveReadinessError('rejected', `${label} ${coverage}`)
  }
  return readiness
}

/** Require PTY self-test coverage, or handshake on platforms that cannot spawn-probe. Older slots without coverage metadata retain the identity-only gate. */
function loomdDaemonCoverageRefusal(readiness: ServeReadiness): string | null {
  const health = readiness.health
  const coverage = health?.terminalDaemon?.selfTest?.coverage
  if (!health || coverage === undefined || coverage === 'pty-spawn') {
    return null
  }
  if (coverage === 'handshake' && health.platform === 'win32') {
    return null
  }
  return (
    `reported terminal-daemon coverage '${String(coverage)}', which does not prove a PTY can ` +
    `be created on ${health.platform}.`
  )
}

export async function probeActiveLoomdReadiness(
  target: LoomdRemoteExecTarget & { remoteInstallDir: string },
  expectation: LoomdActivationExpectation
): Promise<ServeReadiness> {
  assertActiveLoomdLive(
    await execLoomdRemote(target, loomdLivenessProbeCommand(target.host, target.remoteInstallDir)),
    expectation
  )
  return activeLoomdReadinessFromOutput(
    target.host,
    await execLoomdRemote(
      target,
      readLoomdReadinessNowCommand(target.host, target.remoteInstallDir)
    ),
    expectation
  )
}

/** Throws unless the liveness probe's answer proves the active slot's process is running. */
export function assertActiveLoomdLive(
  livenessOutput: string,
  expectation: LoomdActivationExpectation
): void {
  const liveness = parseLoomdLiveness(livenessOutput)
  if (liveness === 'DEAD') {
    throw new LoomdActiveReadinessError(
      'exited',
      `loomd ${expectation.fullVersion} is recorded active but its process has exited.`
    )
  }
  if (liveness === 'NEVER_LAUNCHED') {
    throw new LoomdActiveReadinessError(
      'exited',
      `loomd ${expectation.fullVersion} is recorded active but was never started from its install directory.`
    )
  }
  if (liveness !== 'LIVE') {
    throw new LoomdActiveReadinessError(
      'unverifiable',
      `loomd ${expectation.fullVersion} process state is unverifiable.`
    )
  }
}

export function activeLoomdReadinessFromOutput(
  host: RemoteHostPlatform,
  readinessOutput: string,
  expectation: LoomdActivationExpectation
): ServeReadiness {
  return gatedReadiness(
    parseLoomdReadinessWaitOutput(host, readinessOutput),
    expectation,
    'The active loomd'
  )
}

/** Accept recovery/rollback launches only when they prove the expected build. */
export async function launchLoomdSlotAndAwaitReadiness(
  target: LoomdRemoteExecTarget & {
    readinessTimeoutMs?: number
    sleep?: (ms: number) => Promise<void>
  },
  spec: LoomdLaunchSpec,
  expectation: LoomdActivationExpectation
): Promise<ServeReadiness> {
  const parsed = await launchLoomdAndAwaitReadiness(target, spec)
  try {
    return gatedReadiness(parsed, expectation, `loomd ${spec.fullVersion}`)
  } catch (error) {
    if (!(error instanceof LoomdActiveReadinessError)) {
      throw error
    }
    const message = await withLoomdLogTail(target, spec.remoteInstallDir, error.message)
    throw new LoomdLaunchReadinessError(error.verdict, message)
  }
}
