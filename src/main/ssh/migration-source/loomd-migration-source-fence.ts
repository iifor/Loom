/** Persist journal, fence, then profile flush before remote calls. Crashes may leave a non-authoritative stale journal; a fence without a journal requires destination evidence before release. */
import { randomUUID } from 'node:crypto'
import { getManagedLoomdFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-loomd-ssh-owner'
import type { LoomdMigrationBlocker } from '../../../shared/loomd-migration/loomd-migration-preflight'
import {
  LOOMD_MIGRATION_SOURCE_CUTOVER_VERSION,
  type LoomdMigrationSourceCutover
} from '../../../shared/loomd-migration/loomd-migration-source-cutover'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { assertLoomdMigrationRequestFits } from '../../managed-server/migration/catalog/loomd-migration-request-budget'
import { createLoomdMigrationManifest } from '../../persistence/migrating-loomd-catalog/source/catalog/loomd-migration-manifest-export'
import {
  findLoomdMigrationSourceCutoverForTarget,
  removeLoomdMigrationSourceCutover,
  writeLoomdMigrationSourceCutover
} from '../../persistence/migrating-loomd-catalog/cutover-journals/loomd-migration-cutover-journal'
import {
  confirmLoomdMigrationTerminalsUnderFence,
  type LoomdMigrationTerminalVerdict
} from './loomd-migration-terminal-gate'
import type { SshTargetLoomdClaims } from '../targets/ssh-target-loomd-claims'
import {
  isBlockingLoomdMigrationBlocker,
  preflightLoomdMigrationExport,
  type LoomdMigrationPreflightStore
} from '../targets/ssh-target-loomd-preflight'
import { loomdMigrationRefusalReason } from '../../managed-server/migration/cutover/loomd-migration-refusal-reason'
import {
  preservesLoomdMigrationBridgedPanes,
  type LoomdMigrationPaneLeasePredicate
} from './loomd-migration-bridged-panes'

export const LOOMD_MIGRATION_LEAVE_BEHIND_TERMINALS = 'loomd_migration_leave_behind_terminals'
export const LOOMD_MIGRATION_LEAVE_BEHIND_TERMINALS_REASON =
  'Move anyway needs every terminal on this host closed first, and Loom could not confirm they all exited. Close them, or end them on the host, then connect again.'

export type LoomdMigrationFenceState =
  | { state: 'none' }
  | { state: 'fenced'; cutover: LoomdMigrationSourceCutover }
  /** Empty-host deploys record provisioning intent instead of a migration journal. */
  | { state: 'owned-by-deploy'; environmentId: string }
  /** Unexplained ownership requires recovery, never automatic release. */
  | { state: 'fenced-unverifiable'; environmentId: string }
  /** Stale journals grant no staging authority. */
  | { state: 'stale-journal'; cutover: LoomdMigrationSourceCutover }

/** Throws when the journal cannot be read: an unreadable record keeps the host fenced. */
export function resolveLoomdMigrationFence(
  userDataPath: string,
  target: SshTarget
): LoomdMigrationFenceState {
  const cutover = findLoomdMigrationSourceCutoverForTarget(userDataPath, target.id)
  const ownerEnvironmentId = getManagedLoomdFenceEnvironmentId(target)
  if (cutover) {
    return ownerEnvironmentId === cutover.destinationEnvironmentId &&
      target.generation === cutover.sshTargetGeneration
      ? { state: 'fenced', cutover }
      : { state: 'stale-journal', cutover }
  }
  if (!ownerEnvironmentId) {
    return { state: 'none' }
  }
  return target.loomdProvisioning
    ? { state: 'owned-by-deploy', environmentId: ownerEnvironmentId }
    : { state: 'fenced-unverifiable', environmentId: ownerEnvironmentId }
}

export type LoomdMigrationFenceResult =
  | { outcome: 'fenced'; cutover: LoomdMigrationSourceCutover; resumed: boolean }
  | {
      outcome: 'refused'
      verdict: 'live' | 'unverifiable'
      code: string
      reason: string
      blockers?: LoomdMigrationBlocker[]
    }

export async function fenceLoomdMigrationSource(args: {
  userDataPath: string
  store: LoomdMigrationPreflightStore
  claims: SshTargetLoomdClaims
  targetId: string
  destinationEnvironmentId: string
  destinationName: string
  terminalProof: LoomdMigrationTerminalVerdict
  isBridgedPaneLease?: LoomdMigrationPaneLeasePredicate
  now?: () => Date
  signal?: AbortSignal
}): Promise<LoomdMigrationFenceResult> {
  const target = args.store.getSshTarget(args.targetId)
  if (!target) {
    return refuse('unverifiable', 'loomd_migration_target_not_found', 'The SSH host is gone.')
  }
  const existing = resolveLoomdMigrationFence(args.userDataPath, target)
  if (existing.state === 'fenced') {
    return existing.cutover.destinationEnvironmentId === args.destinationEnvironmentId
      ? { outcome: 'fenced', cutover: existing.cutover, resumed: true }
      : refuse('live', 'loomd_migration_in_progress', 'Another migration holds this SSH host.')
  }
  if (existing.state !== 'none') {
    return refuse(
      'unverifiable',
      `loomd_migration_${existing.state.replaceAll('-', '_')}`,
      fenceStateReason(existing)
    )
  }
  const proof = args.terminalProof
  if (proof.verdict !== 'exited' && proof.verdict !== 'bridged') {
    return refuse(proof.verdict, 'loomd_migration_terminals', proof.reason)
  }
  const preflight = preflightLoomdMigrationExport(
    args.store,
    target.id,
    undefined,
    proof.verdict === 'bridged' ? proof.bridgedPtyIds : []
  )
  if (!preflight.claimable) {
    return {
      ...refuse(
        // Only a proven blocker reads live; one that is merely unanswered stays unverifiable.
        preflight.blockers
          .filter(isBlockingLoomdMigrationBlocker)
          .every((blocker) => blocker.category === 'live-or-unverifiable')
          ? 'unverifiable'
          : 'live',
        'loomd_migration_preflight_blocked',
        loomdMigrationRefusalReason(preflight.blockers)
      ),
      blockers: preflight.blockers
    }
  }
  const generation = args.claims.ensureGeneration(target.id)
  const now = (args.now ?? (() => new Date()))().toISOString()
  const manifest = createLoomdMigrationManifest(
    args.store,
    { ...target, generation },
    { migrationId: randomUUID(), destinationEnvironmentId: args.destinationEnvironmentId }
  )
  if (
    proof.verdict === 'bridged' &&
    target.managedServerLeaveBehind &&
    !preservesLoomdMigrationBridgedPanes(
      manifest.payload,
      args.store.getSshRemotePtyLeases(target.id),
      proof.bridgedPtyIds,
      args.isBridgedPaneLease
    )
  ) {
    return refuse(
      proof.relayVerdict,
      LOOMD_MIGRATION_LEAVE_BEHIND_TERMINALS,
      LOOMD_MIGRATION_LEAVE_BEHIND_TERMINALS_REASON
    )
  }
  // Reject before journaling so an unsendable manifest cannot pin the fence.
  assertLoomdMigrationRequestFits({ manifest })
  const cutover: LoomdMigrationSourceCutover = {
    version: LOOMD_MIGRATION_SOURCE_CUTOVER_VERSION,
    migrationId: manifest.migrationId,
    phase: 'source-fenced',
    startedAt: now,
    updatedAt: now,
    destinationEnvironmentId: args.destinationEnvironmentId,
    destinationName: args.destinationName,
    sshTargetId: target.id,
    sshTargetGeneration: generation,
    manifestSha256: manifest.manifestSha256,
    provenPtyIds: proof.verdict === 'exited' ? proof.provenPtyIds : [],
    ...(proof.verdict === 'bridged' ? { bridgedPtyIds: proof.bridgedPtyIds } : {}),
    // Capture before commit; this journaled export is the evidence of what the destination receives.
    manifest
  }
  writeLoomdMigrationSourceCutover(args.userDataPath, cutover)
  args.claims.fenceForMigration(target.id, args.destinationEnvironmentId, generation)
  await args.claims.flush(args.signal)
  // Recheck under fence for terminals started after the original proof.
  const underFence = confirmLoomdMigrationTerminalsUnderFence(
    args.store,
    target.id,
    args.terminalProof
  )
  if (underFence.verdict !== 'exited' && underFence.verdict !== 'bridged') {
    await releaseUnstagedFence(args, cutover)
    return refuse(underFence.verdict, 'loomd_migration_terminals', underFence.reason)
  }
  return { outcome: 'fenced', cutover, resumed: false }
}

type FenceReleaseArgs = { userDataPath: string; claims: SshTargetLoomdClaims; signal?: AbortSignal }

async function releaseUnstagedFence(
  args: FenceReleaseArgs,
  cutover: LoomdMigrationSourceCutover
): Promise<void> {
  if (cutover.phase !== 'source-fenced') {
    throw new Error('loomd_migration_fence_release_after_stage')
  }
  await releaseLoomdMigrationFence(args, cutover)
}

/** Drop owner before journal so an interrupted release leaves a harmless stale journal, never unexplained ownership. */
export async function releaseLoomdMigrationFence(
  args: FenceReleaseArgs,
  cutover: LoomdMigrationSourceCutover
): Promise<void> {
  args.claims.release(cutover.sshTargetId, cutover.destinationEnvironmentId)
  await args.claims.flush(args.signal)
  removeLoomdMigrationSourceCutover(args.userDataPath, cutover.migrationId)
}

/** Unregistered destinations could stage nothing; registered destinations must prove durable abort instead. */
export async function releaseUndeployedMigrationFence(args: {
  userDataPath: string
  claims: SshTargetLoomdClaims
  targetId: string
  isDestinationRegistered: (environmentId: string) => boolean | Promise<boolean>
  signal?: AbortSignal
}): Promise<'released' | 'none'> {
  const cutover = findLoomdMigrationSourceCutoverForTarget(args.userDataPath, args.targetId)
  if (!cutover) {
    return 'none'
  }
  if (await args.isDestinationRegistered(cutover.destinationEnvironmentId)) {
    throw new Error('loomd_migration_destination_registered')
  }
  await releaseUnstagedFence(args, cutover)
  return 'released'
}

function fenceStateReason(state: LoomdMigrationFenceState): string {
  switch (state.state) {
    case 'owned-by-deploy':
      return 'Loom already runs on this SSH host.'
    case 'fenced-unverifiable':
      return 'This SSH host is held for a migration whose record is missing. Recover it from this host’s Loom server first.'
    case 'stale-journal':
      return 'A migration record names this SSH host but its fence is gone. Resolve that migration first.'
    case 'fenced':
    case 'none':
      return 'This SSH host is not in a state a migration can start from.'
  }
}

function refuse(
  verdict: 'live' | 'unverifiable',
  code: string,
  reason: string
): Extract<LoomdMigrationFenceResult, { outcome: 'refused' }> {
  return { outcome: 'refused', verdict, code, reason }
}
