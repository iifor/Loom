// Rollback restores a pre-activation snapshot: older builds may not understand newer state.
// Stop, rescue, restore, then launch; the rescue and fenced journal allow recovery of interrupted steps.
import { logLoomdActivationOutcome } from '../activation/loomd-activation-outcome-log'
import type { LoomdHostTransport } from './loomd-host-transport'
import type { LoomdActivationRecord } from '../activation/loomd-activation-record'
import type { LoomdTerminalCensus } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import type { LoomdActivationVerdict } from '../activation/loomd-activation-gate'
import type { LoomdDaemonProtocolFacts } from '../activation/loomd-daemon-protocol-crossing'
import { readLoomdActivationRecord } from '../activation/loomd-activation-record-store'
import { sameLoomdActivationRecord } from '../activation/loomd-activation-transaction'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  resolveLoomdActivationReadinessTimeout,
  withLoomdActivationLock
} from '../activation/loomd-activation-lock'
import { loomdActivationFenceRefusal } from '../activation/loomd-activation-fence-hold'
import { LOOMD_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/loomd-distribution/loomd-profile-preflight'
import { rollbackLoomdLocked } from '../lifecycle/loomd-rollback-transition'

export type LoomdRollbackOptions = {
  conn: LoomdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  record: LoomdActivationRecord
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  census: LoomdTerminalCensus
  /** Close terminal admission, then recount under the host lock; any failure is unverifiable. */
  recountCensus: (admissionFenceId?: string) => Promise<LoomdTerminalCensus>
  /** Reopen admission if rollback leaves the incumbent serving. */
  releaseIncumbentAdmission: (admissionFenceId?: string) => Promise<void>
  /** Expected hash from the client's copy of the rollback target. */
  targetBuildHash: string
  /** Protocol facts from the same target bytes. */
  targetDaemonProtocol: LoomdDaemonProtocolFacts
  readinessTimeoutMs?: number
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  signal?: AbortSignal
}

export type LoomdRollbackResult =
  | { outcome: 'rolled-back'; target: string; discarded: string[]; verdict: LoomdActivationVerdict }
  | { outcome: 'refused'; code: string; reason: string }
  | { outcome: 'failed'; code: string; reason: string }

export async function rollbackLoomd(input: LoomdRollbackOptions): Promise<LoomdRollbackResult> {
  const options = {
    ...input,
    readinessTimeoutMs: resolveLoomdActivationReadinessTimeout(
      input.readinessTimeoutMs,
      LOOMD_STARTUP_READINESS_TIMEOUT_MS
    )
  }
  return logLoomdActivationOutcome(
    `rollback to ${options.record.previous ?? 'none'}`,
    () =>
      withLoomdActivationLock(
        options,
        async (lock) => {
          if (
            !sameLoomdActivationRecord(await readLoomdActivationRecord(options), options.record)
          ) {
            return {
              outcome: 'refused',
              code: 'loomd_rollback_record_changed',
              reason:
                'The host activation record changed while this rollback was waiting. Refresh the ' +
                'host state and review the new rollback target before trying again.'
            }
          }
          return rollbackLoomdLocked(options, lock)
        },
        async () => {
          const { code, reason } = await loomdActivationFenceRefusal(options, 'rollback')
          return { outcome: 'refused', code, reason }
        }
      ),
    ['rolled-back']
  )
}
