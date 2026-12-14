// Lock before profile load to prevent concurrent writers; terminal daemons own separate endpoints
// and deliberately survive runtime lock release and restart.
import { randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import {
  compareLoomdProcessIdentity,
  readLoomdProcessIncarnation,
  readLoomdProcessName,
  readLoomdProcessStartedAtMs,
  type LoomdProcessIdentityVerdict,
  type LoomdProcessIncarnation
} from './loomd-process-start-time'
import {
  assertLoomdDataRootIsPrivate,
  LoomdInstanceLockError,
  type LoomdDataRootPrivacyHooks
} from './loomd-data-root-privacy'
import {
  hasErrorCode,
  isProcessAlive
} from '../../daemon/endpoint/identity/daemon-process-inspection'
import { profileStateAccessMachineIdentity } from '../../persistence/profile-state/access/profile-state-access-identity'
import { loomdDataRootIsOnLocalDisk } from './loomd-data-root-locality'
import type { LoomdReclaimHintRuntime } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-stale-lock-reclaim'
import { reclaimedUnexpectedExit } from '../host-lifecycle/loomd-unexpected-exit'
import type { LoomdUnexpectedExit } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-unexpected-exit'
import {
  loomdLockHolderLocality,
  loomdLockHolderUnverifiableError
} from './loomd-lock-holder-locality'
import {
  loomdLockPeer,
  loomdLockSelf,
  loomdPeerIsLiveCloneMachine
} from './loomd-lock-clone-machine'
import {
  MAX_LOOMD_LOCK_BYTES,
  readBoundedLockFile,
  reclaimAndPublish,
  unlinkQuietly,
  type LoomdLockRecoveryOwner
} from './loomd-instance-lock-reclaim'
import {
  describeLockHolder,
  parseLoomdInstanceLockRecord,
  type LoomdLockRecord
} from './loomd-instance-lock-record'
import { holdLoomdInstanceLock, type LoomdInstanceLock } from './loomd-instance-lock-hold'

export const LOOMD_LOCK_FILE_NAME = 'loomd.lock'
// Allow old torn writes time to complete before treating garbled records as abandoned.
const GARBLED_LOCK_GRACE_MS = 10_000

export type LoomdInstanceLockHooks = LoomdDataRootPrivacyHooks & {
  identity?: () => string
  version?: () => string
  now?: () => Date
  /** EPERM still proves the process exists. */
  processIsAlive?: (pid: number) => boolean
  startedAtMs?: (pid: number) => number | null
  incarnation?: (pid: number) => LoomdProcessIncarnation | null
  ownerUid?: (pid: number) => number | null
  processName?: (pid: number) => string | null
  /** Only differs can reject a live PID’s identity. */
  holderIdentity?: (record: LoomdLockRecord) => LoomdProcessIdentityVerdict
  /** Desktop callers must first hold Electron’s single-instance lock to reclaim desktop records. */
  role?: 'loomd' | 'desktop'
  /** Tighten and verify data-root permissions; defaults to on for the loomd role only. */
  enforcePrivateDataRoot?: boolean
  machineIdentity?: () => string | null
  /** Establishes locality for legacy machine-less records. */
  dataRootIsOnLocalDisk?: (dataRoot: string) => boolean
  /** Explicit stale-reclaim confirmation permits judging otherwise unverifiable PIDs locally. */
  reclaimConfirmed?: (record: LoomdLockRecord, role: 'holder' | 'recovery-owner') => boolean
  reclaimHintRuntime?: LoomdReclaimHintRuntime | null
  bootStartedAtMs?: () => number | null
  /** Another process now holds the lock, so this one no longer has the data root to itself. */
  onExclusivityLost?: () => void
}

function defaultIdentity(): string {
  // POSIX names can repeat across containers; filesystem permissions enforce numeric UIDs.
  return process.platform === 'win32'
    ? (userInfo().username ?? 'unknown')
    : String(process.getuid?.() ?? 'unknown')
}

/** Reclaim dead holders only; preserve live or foreign-identity ownership. */
export function acquireLoomdInstanceLock(
  dataRoot: string,
  hooks: LoomdInstanceLockHooks = {}
): LoomdInstanceLock {
  const identity = (hooks.identity ?? defaultIdentity)()
  const isAlive = hooks.processIsAlive ?? isProcessAlive
  const readStartedAt = hooks.startedAtMs ?? readLoomdProcessStartedAtMs
  const readIncarnation = hooks.incarnation ?? readLoomdProcessIncarnation
  const holderIdentity =
    hooks.holderIdentity ??
    ((holder: LoomdLockRecord) =>
      compareLoomdProcessIdentity(holder.pid, holder, {
        startedAtMs: readStartedAt,
        incarnation: readIncarnation,
        ownerUid: hooks.ownerUid,
        platform: hooks.platform
      }))

  try {
    mkdirSync(dataRoot, { recursive: true, mode: 0o700 })
  } catch (error) {
    throw new LoomdInstanceLockError(
      'loomd_data_root_unusable',
      `Cannot create the loomd data root ${dataRoot}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  // Desktop profiles retain existing permissions; loomd tightens its own roots.
  if (hooks.enforcePrivateDataRoot ?? (hooks.role ?? 'loomd') === 'loomd') {
    assertLoomdDataRootIsPrivate(dataRoot, hooks)
  }

  const lockPath = join(dataRoot, LOOMD_LOCK_FILE_NAME)
  const machineIdentity = (hooks.machineIdentity ?? profileStateAccessMachineIdentity)()
  const record: LoomdLockRecord = {
    pid: process.pid,
    startedAtMs: readStartedAt(process.pid),
    ...readIncarnation(process.pid),
    identity,
    version: (hooks.version ?? (() => process.env.LOOM_VERSION ?? 'unknown'))(),
    acquiredAt: (hooks.now ?? (() => new Date()))().toISOString(),
    nonce: randomUUID(),
    role: hooks.role ?? 'loomd',
    ...(machineIdentity ? { machineIdentity } : {}),
    host: hostname()
  }
  const serialized = JSON.stringify(record)
  const platform = hooks.platform ?? process.platform
  const self = loomdLockSelf(record, Date.parse(record.acquiredAt), hooks.bootStartedAtMs?.())

  // Stage then hard-link so canonical records are always complete and never overwrite a holder.
  const publishContents = (contents: string): boolean => {
    const staged = `${lockPath}.staged-${process.pid}-${randomUUID()}`
    try {
      writeFileSync(staged, contents, { flag: 'wx', mode: 0o600 })
      linkSync(staged, lockPath)
      return true
    } catch (error) {
      if (hasErrorCode(error, 'EEXIST')) {
        return false
      }
      throw new LoomdInstanceLockError(
        'loomd_data_root_unusable',
        `Cannot write the loomd instance lock ${lockPath}: ${error instanceof Error ? error.message : String(error)}`
      )
    } finally {
      unlinkQuietly(staged)
    }
  }
  const publish = (): boolean => publishContents(serialized)

  const lockFor = (
    previousUnexpectedExit: LoomdUnexpectedExit | null = null,
    reclaimedContents?: string
  ): LoomdInstanceLock =>
    holdLoomdInstanceLock(lockPath, record, publish, {
      previousUnexpectedExit,
      restoreReclaimedRecord: reclaimedContents
        ? () => {
            try {
              publishContents(reclaimedContents)
            } catch {
              // Losing the notice is better than failing the caller's release.
            }
          }
        : undefined,
      onExclusivityLost: hooks.onExclusivityLost ?? (() => {})
    })
  if (publish()) {
    return lockFor()
  }

  const dataRootIsLocal = (): boolean =>
    (hooks.dataRootIsOnLocalDisk ?? loomdDataRootIsOnLocalDisk)(dataRoot)
  const judgedHere = (holder: LoomdLockRecord, role: 'holder' | 'recovery-owner'): boolean => {
    const peer = loomdLockPeer(holder, role === 'holder' ? lockPath : null)
    const locality = loomdLockHolderLocality(peer, self, dataRootIsLocal, platform)
    return (
      locality === 'local' || (locality === 'unknown' && !!hooks.reclaimConfirmed?.(holder, role))
    )
  }
  const recoveryOwner: LoomdLockRecoveryOwner = {
    record: serialized,
    exited: (ownerRecord) => {
      const owner = parseLoomdInstanceLockRecord(ownerRecord)
      return Boolean(
        owner &&
        owner.identity === identity &&
        judgedHere(owner, 'recovery-owner') &&
        (!isAlive(owner.pid) || holderIdentity(owner) === 'differs')
      )
    }
  }

  const existingContents = readBoundedLockFile(lockPath)
  if (existingContents === null) {
    // Unreadable records cannot prove their holder exited.
    throw new LoomdInstanceLockError(
      'loomd_instance_lock_unreadable',
      `The loomd instance lock at ${lockPath} is unreadable or larger than ` +
        `${MAX_LOOMD_LOCK_BYTES} bytes. Refusing to reclaim it without proof that its holder ` +
        'has exited. Stop loomd and remove the stale lock manually.'
    )
  }
  const existing = parseLoomdInstanceLockRecord(existingContents)
  if (!existing) {
    // Old torn writes become reclaimable only after the writer grace period.
    if (garbledLockIsAbandoned(lockPath)) {
      reclaimAndPublish(lockPath, dataRoot, existingContents, publish, recoveryOwner)
      return lockFor()
    }
    throw new LoomdInstanceLockError(
      'loomd_instance_lock_held',
      `The loomd instance lock at ${lockPath} is still being written by another process. Retry.`
    )
  }
  if (existing.identity !== identity) {
    throw new LoomdInstanceLockError(
      'loomd_instance_lock_foreign_identity',
      `The loomd data root ${dataRoot} is locked by identity ${existing.identity} (pid ` +
        `${existing.pid}); this process runs as ${identity}. Two identities sharing one data ` +
        'root corrupts it. Give each its own LOOM_USER_DATA.'
    )
  }
  const holder = loomdLockPeer(existing, lockPath)
  if (!judgedHere(existing, 'holder')) {
    // Foreign/unverifiable PIDs prove neither absence nor reuse here.
    throw loomdLockHolderUnverifiableError({
      holder: `${describeLockHolder(existing)} (pid ${existing.pid}, started ${existing.acquiredAt})`,
      foreign: loomdLockHolderLocality(holder, self, dataRootIsLocal, platform) === 'foreign',
      ...(loomdPeerIsLiveCloneMachine(holder, self, dataRootIsLocal, platform)
        ? { cloneMachine: { role: hooks.role ?? 'loomd' } }
        : {}),
      dataRoot,
      lockPath,
      hintRuntime:
        hooks.reclaimHintRuntime !== undefined
          ? hooks.reclaimHintRuntime
          : hooks.role === 'desktop'
            ? null
            : { execPath: process.execPath, entry: process.argv[1] }
    })
  }
  // Electron’s already-held lock proves other desktop instances absent despite PID reuse.
  const staleDesktopRecord = hooks.role === 'desktop' && existing.role === 'desktop'
  const verdict = staleDesktopRecord || !isAlive(existing.pid) ? null : holderIdentity(existing)
  if (verdict === 'unproven' && !existing.bootId) {
    throw possiblyReusedPidError(lockPath, existing, hooks.processName ?? readLoomdProcessName)
  }
  if (verdict !== null && verdict !== 'differs') {
    throw new LoomdInstanceLockError(
      'loomd_instance_lock_held',
      `${describeLockHolder(existing)} (pid ${existing.pid}, started ` +
        `${existing.acquiredAt || 'unknown'}) already owns the data root ${dataRoot}. Stop it ` +
        'before starting another, or use a different LOOM_USER_DATA.'
    )
  }
  reclaimAndPublish(lockPath, dataRoot, existingContents, publish, recoveryOwner)
  return lockFor(reclaimedUnexpectedExit(existing, record, self.bootStartedAtMs), existingContents)
}

function possiblyReusedPidError(
  lockPath: string,
  existing: LoomdLockRecord,
  processName: (pid: number) => string | null
): LoomdInstanceLockError {
  const name = processName(existing.pid)
  const holder = existing.role === 'desktop' ? 'the Loom desktop app' : 'loomd'
  return new LoomdInstanceLockError(
    'loomd_instance_lock_held',
    `The loomd instance lock at ${lockPath} names pid ${existing.pid}, which is still running ` +
      `(as ${name ? `"${name}"` : 'an unknown program'}). This lock, written by ${holder} at ` +
      `${existing.acquiredAt}, does not record which boot it came from, so Loom cannot tell ` +
      `whether that process is still ${holder} or an unrelated program that reused the PID. ` +
      `If you are sure ${holder} is not running for this data root, delete ${lockPath} and ` +
      'try again, or use a different LOOM_USER_DATA.'
  )
}

function garbledLockIsAbandoned(lockPath: string): boolean {
  try {
    return Date.now() - statSync(lockPath).mtimeMs > GARBLED_LOCK_GRACE_MS
  } catch {
    return false
  }
}
