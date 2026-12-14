/** Journal only additions made after conversion to the same server; retain the full journal chain and source rows. Stage conflicts leave the changed mark and source intact; uncertain outcomes keep the journal for resume. */
import {
  LOOMD_MIGRATION_SOURCE_CUTOVER_VERSION,
  type LoomdMigrationSourceCutover
} from '../../../../shared/loomd-migration/loomd-migration-source-cutover'
import type { LoomdDeltaMoveResult } from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'
import { recordManagedLoomdMigration } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-loomd-store'
import type { KnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../persistence/loading-store/store'
import {
  abortLoomdMigrationCutover,
  commitLoomdMigrationDestination,
  type LoomdMigrationCutoverContext,
  type LoomdMigrationDestinationCatalog
} from './loomd-migration-cutover-coordinator'
import {
  findLoomdMigrationSourceCutoverForTarget,
  listLoomdMigrationCutoverChainForTarget,
  removeLoomdMigrationSourceCutover,
  writeLoomdMigrationSourceCutover
} from '../../../persistence/migrating-loomd-catalog/cutover-journals/loomd-migration-cutover-journal'
import {
  committedLoomdMigrationChain,
  loomdDeltaSourceStore,
  planLoomdDeltaMove,
  unfinishedLoomdDelta,
  type LoomdDeltaMovePlan
} from './loomd-migration-delta-plan'
import { assertLoomdMigrationRequestFits } from '../catalog/loomd-migration-request-budget'
import { retainLoomdMigrationSource } from '../../../persistence/migrating-loomd-catalog/retained-source/loomd-migration-source-retention'
import {
  assessLoomdMigrationTerminals,
  type LoomdMigrationTerminalVerdict,
  retireProvenExitedLeases,
  type CensusHostRelayTerminals
} from '../../../ssh/migration-source/loomd-migration-terminal-gate'
import {
  currentLoomdSourceFingerprint,
  loomdCatalogFingerprint,
  unmovedLoomdSourceRows,
  withKeptLoomdSourceRows
} from '../../../persistence/migrating-loomd-catalog/retained-source/loomd-retained-source'
import { collectLoomdMigrationSourceCatalog } from '../../../persistence/migrating-loomd-catalog/source/catalog/loomd-source-catalog'
import type { SshTargetLoomdClaims } from '../../../ssh/targets/ssh-target-loomd-claims'
import { loomdMigrationRefusalReason } from './loomd-migration-refusal-reason'
import { errorMessage } from '../../../../shared/errors/error-message'

type LoomdDeltaMoveArgs = {
  userDataPath: string
  store: Store
  claims: SshTargetLoomdClaims
  target: SshTarget
  environment: KnownRuntimeEnvironment
  /** Build the destination after opening its tunnel: re-pairing during open can replace commit credentials. */
  connectDestination: () => Promise<LoomdMigrationDestinationCatalog>
  /** Host census proves exit or identifies terminals preserved by the legacy bridge. */
  censusHost?: CensusHostRelayTerminals | null
  /** Serialize journal-through-commit with all other lifecycle changes to this host. */
  runTargetLifecycle: <T>(targetId: string, operation: () => Promise<T>) => Promise<T>
  now?: () => Date
}

export async function runLoomdDeltaMove(args: LoomdDeltaMoveArgs): Promise<LoomdDeltaMoveResult> {
  const { userDataPath, store, target } = args
  const now = args.now ?? (() => new Date())
  const plan = planLoomdDeltaMove(userDataPath, store, target, { now })
  // Capture baseline with the manifest before awaiting so both describe the same source.
  const planned = currentLoomdSourceFingerprint(store, target)
  if (!plan.resumes && plan.added.length === 0) {
    return refuse('loomd_delta_nothing_new', 'An older build added nothing new to move.')
  }
  if (plan.blockers.length > 0) {
    return {
      ...refuse('loomd_migration_preflight_blocked', loomdMigrationRefusalReason(plan.blockers)),
      blockers: plan.blockers
    }
  }
  if (!plan.resumes) {
    // Reject before journaling or an unsendable delta could pin the fence permanently.
    assertLoomdMigrationRequestFits({ manifest: plan.manifest })
  }
  const terminals = await assessLoomdMigrationTerminals(store, target.id, args.censusHost)
  if (terminals.verdict !== 'exited' && terminals.verdict !== 'bridged') {
    return refuse('loomd_migration_terminals', terminals.reason)
  }
  const settled: SettledTerminals = terminals
  retireProvenExitedLeases(store, target.id, terminals)
  return args.runTargetLifecycle(target.id, async () => {
    // Another move may have journaled or finished while waiting for the lifecycle lock.
    const changedAt = store.getSshTarget(target.id)?.loomdFence?.sourceChangedAt
    const head = findLoomdMigrationSourceCutoverForTarget(userDataPath, target.id)
    if (!changedAt || head?.migrationId !== (plan.resumes ?? plan.head).migrationId) {
      return refuse('loomd_delta_superseded', 'Another move of this host ran first.')
    }
    // Source remains writable before fencing; edits during census must not silently become the manifest's baseline.
    if (!plan.resumes && planned !== currentLoomdSourceFingerprint(store, target)) {
      return refuse(
        'loomd_delta_source_changed',
        'This host changed while the move was starting. Try the move again.'
      )
    }
    const cutover = plan.resumes ?? journalDelta(args, plan, planned, settled, now)
    return commitDelta(args, plan, cutover, changedAt, now)
  })
}

type SettledTerminals = Extract<LoomdMigrationTerminalVerdict, { verdict: 'exited' | 'bridged' }>

function journalDelta(
  args: LoomdDeltaMoveArgs,
  plan: LoomdDeltaMovePlan,
  planned: string,
  terminals: SettledTerminals,
  now: () => Date
): LoomdMigrationSourceCutover {
  const timestamp = now().toISOString()
  const cutover: LoomdMigrationSourceCutover = {
    version: LOOMD_MIGRATION_SOURCE_CUTOVER_VERSION,
    migrationId: plan.manifest.migrationId,
    phase: 'source-fenced',
    startedAt: timestamp,
    updatedAt: timestamp,
    destinationEnvironmentId: plan.environmentId,
    destinationName: plan.head.destinationName,
    sshTargetId: args.target.id,
    sshTargetGeneration: plan.head.sshTargetGeneration,
    manifestSha256: plan.manifest.manifestSha256,
    provenPtyIds: terminals.verdict === 'exited' ? terminals.provenPtyIds : [],
    // COMPAT(legacy-relay-bridge): a move leaves relay terminals running for the bridge too.
    ...(terminals.verdict === 'bridged' ? { bridgedPtyIds: terminals.bridgedPtyIds } : {}),
    supersedesMigrationId: plan.head.migrationId,
    // Retained rows must match the whole source captured with this manifest.
    sourceBaselineFingerprint: planned,
    manifest: plan.manifest
  }
  writeLoomdMigrationSourceCutover(args.userDataPath, cutover)
  return cutover
}

async function commitDelta(
  args: LoomdDeltaMoveArgs,
  plan: LoomdDeltaMovePlan,
  cutover: LoomdMigrationSourceCutover,
  changedAt: string,
  now: () => Date
): Promise<LoomdDeltaMoveResult> {
  const { userDataPath, store, target } = args
  // Clear the changed mark and freeze source for the move.
  store.updateSshTarget(target.id, { loomdFence: { environmentId: plan.environmentId } })
  await args.claims.flush()
  // Record before any new/resumed commit so rollback cannot cross the migration.
  await recordManagedLoomdMigration(userDataPath, plan.environmentId, now().toISOString())
  let destination: LoomdMigrationDestinationCatalog
  try {
    destination = await args.connectDestination()
  } catch (error) {
    // No request reached the server; keep the journal for later resume.
    await restoreChangedMark(args, cutover, changedAt)
    throw error
  }
  const context: LoomdMigrationCutoverContext = {
    userDataPath,
    store: plan.source,
    freshSource: () => loomdDeltaSourceStore(store, target, plan.moved, cutover.manifest),
    claims: args.claims,
    destination,
    now
  }
  try {
    const committed = await commitLoomdMigrationDestination(context, cutover.migrationId)
    if (committed.phase !== 'destination-committed' && committed.phase !== 'source-retired') {
      throw new Error(`loomd_migration_commit_not_proven:${committed.phase}`)
    }
  } catch (error) {
    const released = await releaseUncommittedDelta(args, context, cutover, changedAt)
    if (released === 'released') {
      return refuse('loomd_delta_refused_by_server', errorMessage(error))
    }
    if (released === 'kept') {
      throw error
    }
  }
  await retainLoomdMigrationSource(userDataPath, cutover.migrationId, store, now)
  return { outcome: 'moved', migrationId: cutover.migrationId }
}

/** Release only on proven destination absence; otherwise retain journal for resume. Restore the host's changed mark either way. */
async function releaseUncommittedDelta(
  args: LoomdDeltaMoveArgs,
  context: LoomdMigrationCutoverContext,
  cutover: LoomdMigrationSourceCutover,
  changedAt: string
): Promise<'released' | 'committed' | 'kept'> {
  const restoreMark = (): Promise<void> => restoreChangedMark(args, cutover, changedAt)
  try {
    const result = await abortLoomdMigrationCutover(context, cutover.migrationId, async () => {
      // Restore the mark first so a crash during journal removal leaves a resumable marked host.
      await restoreMark()
      removeLoomdMigrationSourceCutover(args.userDataPath, cutover.migrationId)
    })
    return result.outcome === 'released' ? 'released' : 'committed'
  } catch {
    await restoreMark()
    return 'kept'
  }
}

async function restoreChangedMark(
  args: Pick<LoomdDeltaMoveArgs, 'store' | 'claims'>,
  cutover: LoomdMigrationSourceCutover,
  changedAt: string
): Promise<void> {
  args.store.updateSshTarget(cutover.sshTargetId, {
    loomdFence: { environmentId: cutover.destinationEnvironmentId, sourceChangedAt: changedAt }
  })
  await args.claims.flush()
}

/** Keep older-build changes only in retained profile rows. */
export async function keepLoomdServerVersion(args: {
  userDataPath: string
  store: Store
  claims: SshTargetLoomdClaims
  target: SshTarget
}): Promise<void> {
  const environmentId = args.target.loomdFence?.environmentId
  const chain = listLoomdMigrationCutoverChainForTarget(args.userDataPath, args.target.id)
  if (unfinishedLoomdDelta(chain)) {
    // Unfinished moves may already have copied rows; only commit/abort can decide.
    throw new Error('loomd_delta_move_unfinished')
  }
  const head = committedLoomdMigrationChain(chain).at(-1)
  if (!environmentId || !args.target.loomdFence?.sourceChangedAt || !head) {
    throw new Error('loomd_delta_not_changed')
  }
  const current = collectLoomdMigrationSourceCatalog(args.store, args.target)
  const unmoved = unmovedLoomdSourceRows(current, committedLoomdMigrationChain(chain))
  writeLoomdMigrationSourceCutover(args.userDataPath, {
    ...withKeptLoomdSourceRows(head, unmoved),
    // Explicit reconcile accepts the current retained source as the new baseline.
    sourceBaselineFingerprint: loomdCatalogFingerprint(current)
  })
  args.store.updateSshTarget(args.target.id, { loomdFence: { environmentId } })
  await args.claims.flush()
}

function refuse(
  code: string,
  reason: string
): Extract<LoomdDeltaMoveResult, { outcome: 'refused' }> {
  return { outcome: 'refused', code, reason }
}
