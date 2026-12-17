// This host's pipelines: the clock that starts and resumes rounds, and what the owner reads and decides.
import { join } from 'node:path'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { latestAutomationOccurrenceAtOrBefore } from '../../shared/automations/scheduling/automation-schedule-occurrences'
import { isRunnableAutomationSchedule } from '../../shared/automations/scheduling/automation-schedule-parsing'
import type {
  PipelineConfig,
  PipelineCycleDetail,
  PipelineSummary
} from '../../shared/pipelines/pipeline-records'
import { runtimeBotGroups } from '../bots/bot-group-runtime'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { isHostShuttingDown } from '../startup/quit/host-shutdown-state'
import { pipelineCapabilitiesRoot } from './pipeline-capabilities'
import { PipelineCollector } from './pipeline-collector'
import { PipelineCredentials } from './pipeline-credentials'
import { PipelineDeliveries } from './pipeline-deliveries'
import { PipelineDeliveryDesk } from './pipeline-delivery-desk'
import { requireDeliveryProject } from './pipeline-delivery-workspace'
import { nextPipelineRunAt, pipelineShownDelivery } from './pipeline-overview'
import { assertPipelineDiscussion } from './pipeline-room'
import { PipelineReleaseScripts } from './pipeline-release-scripts'
import { PipelineReleases } from './pipeline-releases'
import { PipelineRounds } from './pipeline-rounds'
import type { CycleRecord, PipelineRecord } from './pipeline-rows'
import { PipelineStore, publicCycle } from './pipeline-store'

const DISCUSSION_CHECK_MS = 60_000
const WORK_CHECK_MS = 15_000
const SCHEDULE_CHECK_MS = 5 * 60_000

export class PipelineService {
  readonly store: PipelineStore
  private readonly collector: PipelineCollector
  private readonly rounds: PipelineRounds
  private readonly work: PipelineDeliveries
  private readonly releases: PipelineReleases
  readonly desk: PipelineDeliveryDesk
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopListening: (() => void) | null = null

  constructor(
    private readonly runtime: LoomRuntimeService,
    userDataPath: string,
    capabilitiesRoot = pipelineCapabilitiesRoot()
  ) {
    this.store = PipelineStore.open(join(userDataPath, 'pipelines.sqlite'))
    this.collector = new PipelineCollector(
      this.store,
      capabilitiesRoot,
      new PipelineCredentials(join(userDataPath, 'pipeline-credentials.json'))
    )
    this.rounds = new PipelineRounds(runtime, this.store, this.collector, () => this.changed())
    this.work = new PipelineDeliveries(runtime, this.store, this.collector, () => this.moved())
    this.releases = new PipelineReleases(
      runtime,
      this.store,
      new PipelineReleaseScripts(this.collector),
      () => this.moved()
    )
    this.desk = new PipelineDeliveryDesk(runtime, this.store, this.work, {
      summary: (id) => this.summary(this.store.get(id)),
      releases: this.releases,
      moved: () => this.moved()
    })
  }

  private get groups() {
    return runtimeBotGroups(this.runtime)
  }

  /** Resumes unfinished rounds and keeps the schedule; safe to call again. */
  start(): void {
    if (this.stopListening) {
      return
    }
    const heard = (groupId: string, threadId: string | undefined) => {
      const cycle = this.store
        .openCycles()
        .find((entry) => entry.groupId === groupId && (entry.threadId ?? undefined) === threadId)
      if (cycle) {
        this.rounds.advanceSoon(cycle.id)
      }
    }
    const { discussionPaused } = this.groups
    discussionPaused.add(heard)
    this.stopListening = () => discussionPaused.delete(heard)
    this.releases.reportInterrupted()
    this.tick()
  }

  stop(): void {
    this.stopListening?.()
    this.stopListening = null
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  /** After anything that may let the next requirement, or a round for a returned one, begin. */
  private moved(): void {
    this.startWaiting()
    this.changed()
  }

  private startWaiting(): void {
    if (isHostShuttingDown() || !this.runtime.bots.enabled()) {
      return
    }
    for (const { id, config } of this.store.list()) {
      const next = this.store.startNextDelivery(id, config.delivery)
      if (next) {
        this.work.advanceSoon(next.id)
      }
      this.store.startReleaseChecks(id, config.delivery && config.release)
      const round = this.store.startReturnedRound(id)
      if (round) {
        this.rounds.advanceSoon(round.id)
      }
    }
    this.releases.advanceAll()
  }

  private changed(): void {
    this.runtime.notifyBotsChanged({ kinds: ['pipelines'] })
    this.schedule()
  }

  // ── Clock ──

  private schedule(): void {
    if (!this.stopListening) {
      return
    }
    if (this.timer) {
      clearTimeout(this.timer)
    }
    const now = Date.now()
    const due = this.store
      .list()
      .flatMap((pipeline) => nextPipelineRunAt(pipeline, now) ?? [])
      .reduce((soonest, at) => Math.min(soonest, at - now), SCHEDULE_CHECK_MS)
    const discussing = this.store.openCycles().some((cycle) => cycle.status === 'discussing')
    const working =
      this.store.workingDeliveries().length > 0 ||
      this.store.releasesIn('checking', 'verifying').length > 0
    const wait = Math.max(
      1_000,
      Math.min(due, working ? WORK_CHECK_MS : discussing ? DISCUSSION_CHECK_MS : due)
    )
    this.timer = setTimeout(() => this.tick(), wait)
    this.timer.unref?.()
  }

  private tick(): void {
    if (isHostShuttingDown()) {
      return
    }
    try {
      if (this.runtime.bots.enabled()) {
        for (const cycle of this.store.openCycles()) {
          this.rounds.advanceSoon(cycle.id)
        }
        for (const delivery of this.store.workingDeliveries()) {
          this.work.advanceSoon(delivery.id)
        }
        this.startWaiting()
        for (const pipeline of this.store.list()) {
          this.runIfDue(pipeline)
        }
      }
    } catch (error) {
      console.warn('[pipelines] could not check the schedule', error)
    }
    this.schedule()
  }

  /** A missed time runs once when the host is back; times before the schedule was set never run. */
  private runIfDue(pipeline: PipelineRecord, now = Date.now()): void {
    const { schedule } = pipeline.config
    if (pipeline.paused || !schedule || !isRunnableAutomationSchedule(schedule)) {
      return
    }
    const due = latestAutomationOccurrenceAtOrBefore(schedule, pipeline.scheduledThrough + 1, now)
    if (due === null) {
      return
    }
    this.store.scheduledThrough(pipeline.id, due)
    const open = this.store.openCycle(pipeline.id)
    // A failed round gives way, unless it still holds briefs its owner has seen.
    if (open?.status === 'failed' && this.store.briefs(open.id).length === 0) {
      this.store.cancel(open.id, 'schedule')
    } else if (open) {
      return
    }
    this.run(pipeline.id)
  }

  // ── Stages ──

  run(pipelineId: string): CycleRecord {
    this.runtime.bots.assertEnabled()
    const cycle = this.store.startCycle(pipelineId)
    this.changed()
    this.rounds.advanceSoon(cycle.id)
    return cycle
  }

  // ── What clients read and ask for ──

  private summary(pipeline: PipelineRecord): PipelineSummary {
    const shown = pipelineShownDelivery(this.store.deliveries(pipeline.id))
    const cycle = this.store.openCycle(pipeline.id) ?? this.store.cycles(pipeline.id, 1)[0] ?? null
    return {
      id: pipeline.id,
      config: pipeline.config,
      paused: pipeline.paused,
      nextRunAt: nextPipelineRunAt(pipeline, Date.now()),
      cycle: cycle && publicCycle(cycle),
      delivery: shown && this.desk.shown(shown)
    }
  }

  list(): PipelineSummary[] {
    return this.store.list().map((pipeline) => this.summary(pipeline))
  }

  read(pipelineId: string) {
    return {
      pipeline: this.summary(this.store.get(pipelineId)),
      cycles: this.store.cycles(pipelineId).map(publicCycle),
      candidates: this.store.candidates(pipelineId),
      deliveries: this.store.deliveries(pipelineId).map((entry) => this.desk.shown(entry))
    }
  }

  readCycle(cycleId: string): PipelineCycleDetail {
    const cycle = this.store.cycle(cycleId)
    return {
      pipeline: this.summary(this.store.get(cycle.pipelineId)),
      cycle: publicCycle(cycle),
      materials: this.store.materials(cycleId),
      briefs: this.store.briefs(cycleId)
    }
  }

  capabilities = () => this.collector.capabilities()
  tryCollect = (collect: PipelineConfig['collect']) => this.collector.tryCollect(collect)

  async trust(capabilityId: string, hash: string): Promise<void> {
    await this.collector.trust(capabilityId, hash)
    this.changed()
  }

  async setCredential(capabilityId: string, name: string, value: string | null): Promise<void> {
    await this.collector.setCredential(capabilityId, name, value)
    this.changed()
  }

  private async assertConfig(config: PipelineConfig): Promise<void> {
    if (config.schedule && !isRunnableAutomationSchedule(config.schedule)) {
      throw new BotFailureError('pipelineSchedule')
    }
    assertPipelineDiscussion(this.groups, config.discussion)
    await this.collector.requireCollector(config.collect)
    if (config.delivery) {
      if (config.delivery.place.kind === 'project') {
        requireDeliveryProject(this.runtime, config.delivery.place.projectId)
      }
      await this.collector.requireTools(config.delivery.capabilityIds, false)
      if (config.release) {
        await this.releases.scripts.requireAll(config.release)
      }
    }
  }

  async create(config: PipelineConfig): Promise<PipelineSummary> {
    this.runtime.bots.assertEnabled()
    await this.assertConfig(config)
    const made = this.store.create(config)
    this.changed()
    return this.summary(made)
  }

  async update(
    id: string,
    changes: { config?: PipelineConfig; paused?: boolean }
  ): Promise<PipelineSummary> {
    if (changes.config) {
      await this.assertConfig(changes.config)
    }
    const saved = this.store.update(id, changes)
    this.changed()
    return this.summary(saved)
  }

  delete(id: string): void {
    this.store.delete(id)
    this.changed()
  }

  confirm(
    cycleId: string,
    briefs: readonly { uid: string; version: number }[],
    by: string
  ): PipelineCycleDetail {
    this.store.confirm(cycleId, briefs, by)
    this.moved()
    return this.readCycle(cycleId)
  }

  sendBack(cycleId: string, comment: string, by: string): PipelineCycleDetail {
    this.store.sendBack(cycleId, comment, by)
    this.changed()
    this.rounds.advanceSoon(cycleId)
    return this.readCycle(cycleId)
  }

  skip(cycleId: string, by: string): void {
    this.store.skip(cycleId, by)
    this.moved()
  }

  retry(cycleId: string): void {
    this.store.retry(cycleId)
    this.changed()
    this.rounds.advanceSoon(cycleId)
  }

  async cancel(cycleId: string, by: string): Promise<void> {
    const cycle = this.store.cycle(cycleId)
    this.store.cancel(cycleId, by)
    this.moved()
    if (cycle.status === 'discussing' && cycle.groupId) {
      await this.groups.stop(cycle.groupId, undefined, cycle.threadId ?? undefined)
    }
  }
}
