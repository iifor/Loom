// Let the active slot gather lock evidence and apply nonce-pinned confirmation; clients only relay it.
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  LOOMD_RECLAIM_STALE_LOCK_FLAG,
  LOOMD_STALE_LOCK_DATA_ROOT_FLAG,
  LOOMD_STALE_LOCK_EXPECT_NONCE_FLAG
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-stale-lock-reclaim'
import type {
  LoomdManagedStaleLockReclaimRequest,
  LoomdManagedStaleLockReclaimResult
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import {
  LOOMD_LAUNCHER_FILENAME,
  LOOMD_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import { withLoomdActivationLock } from '../activation/loomd-activation-lock'
import { readLoomdActivationRecord } from '../activation/loomd-activation-record-store'
import { followLaunchedServerPort, withManagedLoomdLifecycle } from './loomd-managed-lifecycle'
import { managedLoomdSlot, resolveLinkedLoomdContext } from './loomd-managed-runtime-context'
import { selectLoomdSlotRuntimeCommand } from '../install/loomd-remote-runtime'
import { execLoomdRemote } from '../install/loomd-remote-runtime-control'
import { loomdSlotDir, type LoomdSlotOptions } from '../activation/loomd-recovery-slot'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { wakeStoppedManagedLoomd } from './loomd-managed-wake'
import { LOOMD_LOCK_FILE_NAME } from '../../loomd/instance-lock/loomd-instance-lock'
import { errorMessage } from '../../../shared/errors/error-message'

const ReclaimStatusSchema = lazyZodSchema(() =>
  z.enum(['none', 'eligible', 'refused', 'reclaimed'])
)

// Unknown newer statuses map to no-answer rather than failing reply parsing.
const ReclaimAnswerSchema = lazyZodSchema(() =>
  z.object({
    status: z.string(),
    lockPath: z.string(),
    message: z.string(),
    evidence: z
      .object({
        pid: z.number(),
        host: z.string(),
        bootId: z.string(),
        currentBootId: z.string(),
        ageMinutes: z.number(),
        nonce: z.string().optional()
      })
      .optional()
  })
)

const RECLAIM_UNSUPPORTED_SENTINEL = 'LOOM_STALE_LOCK_RECLAIM_UNSUPPORTED'
const RECLAIM_UNPINNED_SENTINEL = 'LOOM_STALE_LOCK_RECLAIM_UNPINNED'

type ReclaimAnswer = Omit<z.infer<typeof ReclaimAnswerSchema>, 'status'> & {
  status: z.infer<typeof ReclaimStatusSchema>
}

type SlotReclaim =
  | { status: 'answered'; answer: ReclaimAnswer }
  /** Slots without nonce pinning require manual reclamation. */
  | { status: 'unsupported' | 'unpinned' | 'no-answer' | 'busy'; message: string }

export async function runManagedLoomdStaleLockReclaim(
  userDataPath: string,
  selector: string,
  request: LoomdManagedStaleLockReclaimRequest
): Promise<LoomdManagedStaleLockReclaimResult> {
  return await withManagedLoomdLifecycle(
    userDataPath,
    selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedLoomdContext(environment, deployment)
      if (context.host.os !== 'linux') {
        return unsupported('This host’s Loom server has no stale-lock recovery.')
      }
      const slot = managedLoomdSlot(context, deployment.remotePort)
      // Serialize reclamation with launch so wake cannot race lock removal.
      const ran = await withLoomdActivationLock(
        slot,
        () => runOnActiveSlot(slot, request),
        (): SlotReclaim => ({
          status: 'busy',
          message: 'An update, rollback or recovery holds this host; try again when it finishes.'
        })
      )
      if (ran.status === 'unsupported') {
        const lockPath = joinRemotePath(slot.host, slot.userDataDir, LOOMD_LOCK_FILE_NAME)
        return { status: 'unsupported', message: ran.message, lockPath }
      }
      if (ran.status === 'unpinned') {
        return { status: 'unsupported', message: ran.message, reclaimWithoutPin: true }
      }
      if (ran.status !== 'answered') {
        return { status: ran.status, message: ran.message }
      }
      const { answer } = ran
      if (answer.status !== 'reclaimed') {
        return { ...answer, status: answer.status }
      }
      const reclaimed = {
        status: 'reclaimed',
        environmentId: environment.id,
        message: answer.message,
        lockPath: answer.lockPath,
        ...(answer.evidence ? { evidence: answer.evidence } : {})
      } as const
      const notRestarted = await restartAfterReclaim(userDataPath, environment.id, slot)
      return notRestarted ? { ...reclaimed, notRestarted } : reclaimed
    }
  )
}

/** Preserve successful reclamation even if restart fails; return the restart warning. */
async function restartAfterReclaim(
  userDataPath: string,
  environmentId: string,
  slot: LoomdSlotOptions
): Promise<string | null> {
  try {
    const wake = await wakeStoppedManagedLoomd(slot)
    if (wake.outcome !== 'started' && wake.outcome !== 'serving') {
      return wake.outcome === 'recovery-refused'
        ? wake.reason
        : `The lock was cleared, but this host’s Loom server did not start (${wake.outcome}); reconnect to start it.`
    }
    await followLaunchedServerPort(userDataPath, environmentId)
    return null
  } catch (error) {
    // Still return a result so callers can reconnect and clear stale notes.
    return `The lock was cleared, but this host’s Loom server did not start: ${errorMessage(error)}`
  }
}

async function runOnActiveSlot(
  slot: LoomdSlotOptions,
  request: LoomdManagedStaleLockReclaimRequest
): Promise<SlotReclaim> {
  // Another client may change the active slot while this one waits for the lock.
  const active = (await readLoomdActivationRecord(slot)).active
  if (!active) {
    return { status: 'unsupported', message: 'This host has no activated Loom server.' }
  }
  const slotDir = loomdSlotDir(slot, active)
  const standalone = joinRemotePath(slot.host, slotDir, 'loomd')
  const entry = joinRemotePath(slot.host, slotDir, LOOMD_LAUNCHER_FILENAME)
  const bundle = joinRemotePath(slot.host, slotDir, LOOMD_SERVER_ENTRY_FILENAME)
  const confirm = request.yes
    ? ` ${LOOMD_STALE_LOCK_EXPECT_NONCE_FLAG} ${quotePosixShell(request.expectNonce)} --yes`
    : ''
  // Check support first: old slots might start serving or reclaim an unapproved replacement lock.
  const command =
    `if [ -x ${quotePosixShell(standalone)} ]; then ` +
    `unset BUN_BE_BUN BUN_OPTIONS; ` +
    `${quotePosixShell(standalone)} ${LOOMD_RECLAIM_STALE_LOCK_FLAG} ` +
    `${LOOMD_STALE_LOCK_DATA_ROOT_FLAG} ${quotePosixShell(slot.userDataDir)} --json${confirm}; ` +
    `elif grep -qF -- ${quotePosixShell(LOOMD_STALE_LOCK_EXPECT_NONCE_FLAG)} ${quotePosixShell(bundle)} 2>/dev/null; then ` +
    `${selectLoomdSlotRuntimeCommand(slot.host, slotDir, '')} && ` +
    `"$loomd_runtime" ${quotePosixShell(entry)} ${LOOMD_RECLAIM_STALE_LOCK_FLAG} ` +
    `${LOOMD_STALE_LOCK_DATA_ROOT_FLAG} ${quotePosixShell(slot.userDataDir)} --json${confirm}; ` +
    `elif grep -qF -- ${quotePosixShell(LOOMD_RECLAIM_STALE_LOCK_FLAG)} ${quotePosixShell(bundle)} 2>/dev/null; then ` +
    `echo ${RECLAIM_UNPINNED_SENTINEL}; else echo ${RECLAIM_UNSUPPORTED_SENTINEL}; fi`
  let output: string
  try {
    output = await execLoomdRemote(slot, command)
  } catch (error) {
    // Non-reclaimed outcomes exit nonzero but still print structured replies.
    if (!isSshCommandExitError(error)) {
      throw error
    }
    output = error.stdout
  }
  const lines = output.split('\n').map((line) => line.trim())
  if (lines.includes(RECLAIM_UNSUPPORTED_SENTINEL)) {
    return unsupported('This host’s Loom server predates the stale-lock recovery.')
  }
  if (lines.includes(RECLAIM_UNPINNED_SENTINEL)) {
    return {
      status: 'unpinned',
      message: 'This host’s Loom server is too old for Loom to clear the lock from here.'
    }
  }
  const answer = parseReclaimAnswer(output)
  return answer
    ? { status: 'answered', answer }
    : {
        status: 'no-answer',
        message: 'This host’s Loom server gave no answer Loom understands to the stale-lock check.'
      }
}

function parseReclaimAnswer(output: string): ReclaimAnswer | null {
  const line = output
    .trim()
    .split('\n')
    .findLast((candidate) => candidate.trim().startsWith('{'))
  if (!line) {
    return null
  }
  try {
    const parsed = ReclaimAnswerSchema.safeParse(JSON.parse(line))
    const status = ReclaimStatusSchema.safeParse(parsed.data?.status)
    return parsed.success && status.success ? { ...parsed.data, status: status.data } : null
  } catch {
    return null
  }
}

function unsupported(message: string): { status: 'unsupported'; message: string } {
  return { status: 'unsupported', message }
}
