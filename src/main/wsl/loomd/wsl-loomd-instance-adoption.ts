/** Adopt serving unrecorded loomd under the activation fence only when lock, readiness and installed build identify the same process. Never kill it without census; launching another loses the instance lock. Normal update admission handles version changes. */
import { LOOMD_LOCK_FILE_NAME } from '../../loomd/instance-lock/loomd-instance-lock'
import {
  parseLoomdInstanceLockRecord,
  type LoomdLockRecord
} from '../../loomd/instance-lock/loomd-instance-lock-record'
import { compareLoomdProcessIdentity } from '../../loomd/instance-lock/loomd-process-start-time'
import type { LoomdActivationRecord } from '../../managed-server/activation/loomd-activation-record'
import {
  readLoomdActivationRecord,
  writeLoomdActivationRecord
} from '../../managed-server/activation/loomd-activation-record-store'
import { evaluateLoomdActivation } from '../../managed-server/activation/loomd-activation-gate'
import { withLoomdActivationLock } from '../../managed-server/activation/loomd-activation-lock'
import { sameLoomdActivationRecord } from '../../managed-server/activation/loomd-activation-transaction'
import { readLoomdActivationTransaction } from '../../managed-server/activation/loomd-activation-transaction-store'
import { readRemoteLoomdManagedStopTarget } from '../../managed-server/lifecycle/loomd-managed-remote-stop'
import {
  loomdSlotDir,
  resolveLoomdSlotIdentity,
  type LoomdSlotOptions
} from '../../managed-server/activation/loomd-recovery-slot'
import { LOOMD_PID_FILENAME } from '../../managed-server/install/loomd-remote-host-support'
import {
  parseLoomdReadinessWaitOutput,
  readLoomdReadinessNowCommand
} from '../../managed-server/install/loomd-remote-readiness-wait'
import { readBoundedLoomdRemoteRecord } from '../../managed-server/install/loomd-remote-record-file'
import { execLoomdRemote } from '../../managed-server/install/loomd-remote-runtime-control'
import {
  LOOMD_INSTALL_MODEL,
  remoteInstallDirName,
  remoteInstallVersionDirRegex
} from '../../managed-server/install/remote-install-model'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import {
  readWslGuestIdentity,
  wslGuestLoomdIncarnation,
  type WslGuestIdentity
} from '../execution/wsl-guest-process-identity'
import type { WslLoomdInstanceLockRead } from './wsl-loomd-connect-state-snapshot'

const LOCK_RECORD_MAX_BYTES = 64 * 1024
const UNRECORDED_LOOMD_CODE = 'wsl_loomd_unrecorded_instance_unverifiable'

export type WslLoomdAdoption =
  | { outcome: 'none' }
  | { outcome: 'adopted'; version: string; pid: number; record: LoomdActivationRecord }

export class WslLoomdUnrecordedInstanceError extends Error {
  readonly code = UNRECORDED_LOOMD_CODE
  constructor(message: string) {
    super(message)
    this.name = 'WslLoomdUnrecordedInstanceError'
  }
}

type LockHolder = { pid: number; version: string }

async function readLiveLockHolder(
  slot: LoomdSlotOptions,
  preRead?: WslLoomdInstanceLockRead
): Promise<LockHolder | null> {
  const lockPath = joinRemotePath(slot.host, slot.userDataDir, LOOMD_LOCK_FILE_NAME)
  const read =
    preRead ?? (await readBoundedLoomdRemoteRecord(slot, lockPath, LOCK_RECORD_MAX_BYTES))
  const lock = read.state === 'present' ? parseLoomdInstanceLockRecord(read.raw) : null
  // Desktop-role or malformed locks identify no loomd to adopt.
  if (!lock || lock.role === 'desktop') {
    return null
  }
  // Adopt only proven-live holders; otherwise let the host's instance lock arbitrate launch.
  // The snapshot's identity counts only if it was read for this same pid.
  const known =
    preRead?.state === 'present' && preRead.holder?.pid === lock.pid ? preRead.holder.guest : null
  return (await lockHolderLiveness(slot, lock, known)) === 'live'
    ? { pid: lock.pid, version: lock.version }
    : null
}

type LockHolderLiveness = 'live' | 'unverifiable' | 'exited'

/** A PID is no identity after a distro restart reuses it: the lock's boot id and start ticks are. */
async function lockHolderLiveness(
  slot: LoomdSlotOptions,
  lock: LoomdLockRecord,
  known: WslGuestIdentity | null = null
): Promise<LockHolderLiveness> {
  const guest = known ?? (await readWslGuestIdentity(slot.conn, lock.pid))
  if (!guest) {
    return 'unverifiable'
  }
  const incarnation = wslGuestLoomdIncarnation(guest)
  // The guest answered, and no process has that PID.
  if (!incarnation) {
    return 'exited'
  }
  // Compare boot IDs case-insensitively because readers normalize them.
  const recorded = lock.bootId ? { ...lock, bootId: lock.bootId.toLowerCase() } : lock
  const verdict = compareLoomdProcessIdentity(lock.pid, recorded, {
    incarnation: () => incarnation,
    // Ignore wall-clock starts: guest clocks jump after host sleep.
    startedAtMs: () => null,
    platform: 'linux'
  })
  return verdict === 'matches' ? 'live' : verdict === 'differs' ? 'exited' : 'unverifiable'
}

async function readSlotPid(slot: LoomdSlotOptions, version: string): Promise<number | null> {
  const pidFile = joinRemotePath(slot.host, loomdSlotDir(slot, version), LOOMD_PID_FILENAME)
  const raw = await execLoomdRemote(slot, `cat ${quotePosixShell(pidFile)} 2>/dev/null || true`)
  const pid = Number.parseInt(raw.trim(), 10)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

/** The holder's slot must publish readiness for this pid, from the build installed there. */
async function proveHolderServesItsSlot(slot: LoomdSlotOptions, holder: LockHolder): Promise<void> {
  const label = `An loomd (pid ${holder.pid}, ${holder.version}) is running in this distro but is not the recorded one`
  const dirName = remoteInstallDirName(LOOMD_INSTALL_MODEL, holder.version)
  if (!remoteInstallVersionDirRegex(LOOMD_INSTALL_MODEL).test(dirName)) {
    throw new WslLoomdUnrecordedInstanceError(`${label}, and its version is not a slot name.`)
  }
  const target = await readRemoteLoomdManagedStopTarget(slot, holder.version)
  if (target.state !== 'ready' || target.context.instance.pid !== holder.pid) {
    throw new WslLoomdUnrecordedInstanceError(
      `${label}, and it cannot be identified: ${target.state === 'refused' ? target.reason : 'its readiness names another process.'}`
    )
  }
  const identity = await resolveLoomdSlotIdentity(slot, holder.version)
  const readiness = parseLoomdReadinessWaitOutput(
    slot.host,
    await execLoomdRemote(slot, readLoomdReadinessNowCommand(slot.host, identity.remoteDir))
  )
  const verdict = evaluateLoomdActivation(
    readiness.state === 'ready' ? readiness.readiness : null,
    {
      buildHash: identity.buildHash,
      fullVersion: identity.version
    }
  )
  if (verdict.decision === 'reject') {
    throw new WslLoomdUnrecordedInstanceError(`${label}, and ${verdict.reason}`)
  }
}

function adoptedRecord(
  record: LoomdActivationRecord,
  version: string,
  now: Date
): LoomdActivationRecord {
  if (record.active === version) {
    return record
  }
  const { activeAppVersion, previousAppVersion: _previousAppVersion, ...rest } = record
  return {
    ...rest,
    active: version,
    previous: record.active ?? record.previous,
    ...(record.active && activeAppVersion ? { previousAppVersion: activeAppVersion } : {}),
    activatedAt: now.toISOString(),
    // Prelaunch snapshot belongs to another activation; rollback must not restore it.
    snapshot: null
  }
}

/** Adopt lock owners missing from record/pid file only with proof; otherwise refuse rather than launch into an occupied instance lock. */
export async function adoptUnrecordedWslLoomd(
  slot: LoomdSlotOptions,
  record: LoomdActivationRecord,
  now: () => Date = () => new Date(),
  /** This connect's snapshot of the lock; the fenced re-check below always reads the host. */
  preReadLock?: WslLoomdInstanceLockRead
): Promise<WslLoomdAdoption> {
  const holder = await readLiveLockHolder(slot, preReadLock)
  if (!holder) {
    return { outcome: 'none' }
  }
  if (
    record.active === holder.version &&
    (await readSlotPid(slot, holder.version)) === holder.pid
  ) {
    return { outcome: 'none' }
  }
  await proveHolderServesItsSlot(slot, holder)
  return withLoomdActivationLock(
    slot,
    async () => {
      const current = await readLoomdActivationRecord(slot)
      if (!sameLoomdActivationRecord(current, record)) {
        throw new WslLoomdUnrecordedInstanceError(
          'The activation record changed while an unrecorded loomd was being adopted. Retry.'
        )
      }
      if (await readLoomdActivationTransaction(slot)) {
        throw new WslLoomdUnrecordedInstanceError(
          'An interrupted activation is pending, so an unrecorded loomd cannot be adopted yet.'
        )
      }
      const again = await readLiveLockHolder(slot)
      if (again?.pid !== holder.pid || again.version !== holder.version) {
        throw new WslLoomdUnrecordedInstanceError(
          'The unrecorded loomd changed while it was being adopted. Retry.'
        )
      }
      const pidFile = joinRemotePath(
        slot.host,
        loomdSlotDir(slot, holder.version),
        LOOMD_PID_FILENAME
      )
      await execLoomdRemote(
        slot,
        `(umask 077 && printf '%s\\n' ${String(holder.pid)} > ${quotePosixShell(pidFile)})`
      )
      const next = adoptedRecord(current, holder.version, now())
      if (next !== current) {
        await writeLoomdActivationRecord(slot, next)
      }
      return {
        outcome: 'adopted' as const,
        version: holder.version,
        pid: holder.pid,
        record: next
      }
    },
    () => {
      throw new WslLoomdUnrecordedInstanceError(
        'Another Loom is changing this distro’s server, so an unrecorded loomd cannot be adopted now.'
      )
    }
  )
}
