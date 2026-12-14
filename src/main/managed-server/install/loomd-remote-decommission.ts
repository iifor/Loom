// Journal instance-bound stop under the activation fence; refuse live/unknown terminal census and deactivate only after proven exit.
import { randomUUID } from 'node:crypto'
import type { LoomdActivationRecord } from '../activation/loomd-activation-record'
import {
  readLoomdActivationRecord,
  writeLoomdActivationRecord
} from '../activation/loomd-activation-record-store'
import { sameLoomdActivationRecord } from '../activation/loomd-activation-transaction'
import { writeLoomdActivationTransaction } from '../activation/loomd-activation-transaction-store'
import { withLoomdActivationLock } from '../activation/loomd-activation-lock'
import { loomdActivationFenceRefusal } from '../activation/loomd-activation-fence-hold'
import { runFencedStop } from '../activation/loomd-fenced-stop'
import {
  committedLoomdDecommissionRecord,
  createLoomdDecommissionTransaction,
  withLoomdDecommissionProcessExited,
  withLoomdDecommissionStopDispatched
} from '../lifecycle/loomd-decommission-transaction'
import {
  createLoomdManagedStopRequest,
  readRemoteLoomdManagedStopTarget
} from '../lifecycle/loomd-managed-remote-stop'
import { settleLoomdDecommissionStop } from '../lifecycle/loomd-decommission-stop'
import type { LoomdSlotOptions } from '../activation/loomd-recovery-slot'
import type { LoomdDecommissionResult } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-decommission'
import {
  describeLoomdLiveWork,
  LOOMD_UPDATE_ADMISSION_FENCE_MS,
  type LoomdTerminalCensus
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import type { LoomdTerminalCensusRequestOptions } from '../lifecycle/loomd-terminal-census-client'

type LoomdDecommissionOptions = LoomdSlotOptions & {
  /** Refuse if the host record changed since caller review. */
  record: LoomdActivationRecord
  /** Fresh census must prove no live or uncounted terminals. */
  census: LoomdTerminalCensus
  fencedCensus?: (options: LoomdTerminalCensusRequestOptions) => Promise<LoomdTerminalCensus>
  now?: () => Date
}

type Refusal = Extract<LoomdDecommissionResult, { outcome: 'refused' }>

function refuse(verdict: Refusal['verdict'], code: string, reason: string): Refusal {
  return { outcome: 'refused', verdict, code, reason }
}

function censusRefusal(census: LoomdTerminalCensus): Refusal | null {
  if (census.liveSessions === null) {
    return refuse(
      'unverifiable',
      'loomd_decommission_census_unavailable',
      'The terminal daemon did not answer a session count, so decommissioning could end ' +
        'running work. Retry when the host answers.'
    )
  }
  if (census.liveSessions > 0) {
    return refuse(
      'live',
      'loomd_decommission_terminals_running',
      `This host still has ${describeLoomdLiveWork(census.liveSessions, census.liveRelays)}. ` +
        'Close them before decommissioning the server.'
    )
  }
  return null
}

export async function decommissionRemoteLoomd(
  options: LoomdDecommissionOptions
): Promise<LoomdDecommissionResult> {
  const now = options.now ?? ((): Date => new Date())
  return withLoomdActivationLock(
    options,
    async (lock) => {
      const record = await readLoomdActivationRecord(options)
      if (!sameLoomdActivationRecord(record, options.record)) {
        return refuse(
          'unverifiable',
          'loomd_decommission_record_changed',
          'The host activation record changed since it was reviewed. Refresh and try again.'
        )
      }
      const activeVersion = record.active
      if (!activeVersion) {
        return refuse(
          'unverifiable',
          'loomd_decommission_nothing_active',
          'No loomd version is active on this host, so there is nothing to decommission.'
        )
      }
      const census = censusRefusal(options.census)
      if (census) {
        return census
      }
      const target = await readRemoteLoomdManagedStopTarget(options, activeVersion)
      if (target.state === 'refused') {
        return refuse(target.verdict, target.code, target.reason)
      }

      let transaction = createLoomdDecommissionTransaction({
        transactionId: randomUUID(),
        recordBefore: { ...record, active: activeVersion },
        now: now()
      })
      const prepared = transaction
      const prepare = () => writeLoomdActivationTransaction(options, prepared)
      const stale = (): Refusal =>
        refuse(
          'unverifiable',
          'loomd_decommission_census_stale',
          'The terminal count may have gone stale before stopping the server. Retry when ready.'
        )
      const dispatch = async (admissionDeadline?: number, stillFenced?: () => boolean) => {
        lock.retainOnError()
        const stopRequest = createLoomdManagedStopRequest(
          target.context,
          transaction.transactionId,
          admissionDeadline
        )
        // Persist the exact request before the command may deliver it.
        transaction = withLoomdDecommissionStopDispatched(prepared, stopRequest, now())
        await writeLoomdActivationTransaction(options, transaction)
        if (stillFenced && !stillFenced()) {
          await prepare()
          return { state: 'stale' as const }
        }
        return settleLoomdDecommissionStop(options, stopRequest, stillFenced)
      }
      let settlement: Awaited<ReturnType<typeof dispatch>>
      const count = options.fencedCensus
      if (target.fencedManagedStop && count) {
        const fenced = await runFencedStop({
          admissionFenceId: transaction.transactionId,
          recountCensus: (admissionFenceId) =>
            count({ admissionFenceId, closeAdmissionForMs: LOOMD_UPDATE_ADMISSION_FENCE_MS }),
          releaseIncumbentAdmission: async (admissionFenceId) => {
            await count({ admissionFenceId, closeAdmissionForMs: 0 })
          },
          now: () => now().getTime(),
          refuse: (recount) => censusRefusal(recount) ?? fencedCensusRefusal(recount),
          prepare,
          stale,
          stop: (stillFenced, deadline) => dispatch(deadline, stillFenced),
          stopMayHaveBeenSent: (result) => result.state === 'unsettled' || result.state === 'exited'
        })
        if ('refused' in fenced) {
          return fenced.refused
        }
        settlement = fenced.stopped
      } else {
        await prepare()
        settlement = await dispatch()
      }
      if (settlement.state === 'stale') {
        return stale()
      }
      if (settlement.state === 'withdrawn') {
        return refuse(settlement.verdict, 'loomd_decommission_stop_withdrawn', settlement.reason)
      }
      if (settlement.state === 'unsettled') {
        lock.retain()
        return refuse(settlement.verdict, 'loomd_decommission_stop_unsettled', settlement.reason)
      }
      transaction = withLoomdDecommissionProcessExited(transaction, now())
      await writeLoomdActivationTransaction(options, transaction)
      await writeLoomdActivationRecord(options, committedLoomdDecommissionRecord(transaction))
      return {
        outcome: 'decommissioned',
        version: activeVersion,
        retirement: settlement.retirement
      }
    },
    async () => {
      const refusal = await loomdActivationFenceRefusal(options, 'stop')
      return refuse('unverifiable', refusal.code, refusal.reason)
    }
  )
}

function fencedCensusRefusal(census: LoomdTerminalCensus): Refusal | null {
  if (!census.admissionClosedUntil || census.chatSessions == null) {
    return refuse(
      'unverifiable',
      'loomd_decommission_census_unavailable',
      'The server could not fence new launches and count live work. Retry when the host answers.'
    )
  }
  if (census.chatSessions > 0) {
    return refuse(
      'live',
      'loomd_decommission_chats_running',
      'Chats are still running on this host. Close them before decommissioning the server.'
    )
  }
  return null
}
