// What one attempt begins with: the flow, the tools, the workspace, and the words that start it.
import { randomUUID } from 'node:crypto'
import { isTuiAgent } from '../../shared/agent-launch/catalog/tui-agent-config'
import { TUI_AGENT_DISPLAY_NAMES } from '../../shared/agent-launch/catalog/tui-agent-display-names'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { englishTranslate } from '../../shared/i18n/english-translate'
import type { CollaborationFlow } from '../../shared/orchestration/collaboration-flow'
import { readCollaborationFlows } from '../../shared/orchestration/collaboration-flow-catalog'
import { collaborationWorkflowText } from '../../shared/orchestration/collaboration-workflow-text'
import { pipelineBriefMarkdown } from '../../shared/pipelines/pipeline-brief-text'
import type { PipelineDeliveryConfig } from '../../shared/pipelines/pipeline-delivery'
import { detectInstalledAgentsWithShellPathHydration } from '../preflight/installed-agent-detection'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import type { PipelineCollector } from './pipeline-collector'
import { pipelineDeliveryPost, pipelineDeliverySendBackPost } from './pipeline-delivery-post'
import { deliveryPlaceExists, openDeliveryPlace } from './pipeline-delivery-workspace'
import type { DeliveryRecord } from './pipeline-rows'
import type { PipelineStore } from './pipeline-store'

export class PipelineDeliveryStart {
  constructor(
    private readonly runtime: LoomRuntimeService,
    private readonly store: PipelineStore,
    private readonly collector: PipelineCollector
  ) {}

  private flow(config: PipelineDeliveryConfig): CollaborationFlow {
    const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
    const { flows, defaultFlow } = readCollaborationFlows(
      this.runtime.requireStore().getSettings().collaborationFlows,
      translate
    )
    const flow = config.flowId ? flows.find((entry) => entry.id === config.flowId) : defaultFlow
    if (!flow || flow.stages.length === 0) {
      throw new BotFailureError('pipelineFlowGone')
    }
    return {
      ...flow,
      stages: flow.stages.map((stage) => ({ ...stage, maxSendBacks: config.maxSendBacks }))
    }
  }

  private async usable({ workspace, folder }: DeliveryRecord): Promise<boolean> {
    return workspace !== null && folder !== null && deliveryPlaceExists(this.runtime, workspace)
  }

  private async placed(
    delivery: DeliveryRecord,
    config: PipelineDeliveryConfig
  ): Promise<{ delivery: DeliveryRecord; reused: boolean }> {
    if (await this.usable(delivery)) {
      return { delivery, reused: delivery.attempt > 1 }
    }
    // A rewritten requirement carries on where its last version was made.
    let earlier: DeliveryRecord | undefined
    for (const entry of this.store.deliveries(delivery.pipelineId)) {
      if (
        entry.briefUid === delivery.briefUid &&
        entry.id !== delivery.id &&
        JSON.stringify(entry.config?.place) === JSON.stringify(config.place) &&
        (await this.usable(entry))
      ) {
        earlier = entry
        break
      }
    }
    const place =
      earlier?.workspace && earlier.folder
        ? { workspace: earlier.workspace, folder: earlier.folder }
        : await openDeliveryPlace(
            this.runtime,
            delivery,
            config.place,
            config.place.kind === 'project'
              ? (this.store.liveRelease(config.place.projectId)?.commit ?? null)
              : null
          )
    this.store.deliveryPlaced(delivery.id, place)
    return { delivery: this.store.delivery(delivery.id), reused: earlier !== undefined }
  }

  /** The workspace, the chat and what to tell it; a chat that reported a result is asked again. */
  async prepare(
    start: DeliveryRecord,
    config: PipelineDeliveryConfig
  ): Promise<{ delivery: DeliveryRecord; sessionId: string; text: string }> {
    const flow = this.flow(config)
    const tools = await this.collector.requireTools(config.capabilityIds, true)
    const { delivery, reused } = await this.placed(start, config)
    const { workspace, folder } = delivery
    if (!workspace || !folder) {
      throw new BotFailureError('pipelineDeliveryMoved')
    }
    const scenario = this.store.get(delivery.pipelineId).config
    const attempts = this.store.attempts(delivery.id)
    const comment = attempts.at(-1)?.comment ?? null
    // The chat that reported a result still knows the work; one that broke off is replaced.
    if (comment && reused && delivery.sessionId && attempts.at(-2)?.result) {
      const text = pipelineDeliverySendBackPost(scenario, delivery.briefVersion, comment)
      return { delivery, sessionId: delivery.sessionId, text }
    }
    const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
    const text = pipelineDeliveryPost({
      scenario,
      version: delivery.briefVersion,
      requirement: pipelineBriefMarkdown(
        this.store.briefAt(delivery.briefUid, delivery.briefVersion),
        translate
      ),
      workflow: collaborationWorkflowText({
        flow,
        available: await this.installedAgents(),
        translate,
        agentLabel: (agent) => (isTuiAgent(agent) ? TUI_AGENT_DISPLAY_NAMES[agent] : agent)
      }),
      place: { workspace: workspace.path, folder, git: workspace.base !== null },
      tools,
      comment,
      earlierWork: reused
    })
    return { delivery, sessionId: randomUUID(), text }
  }

  private async installedAgents(): Promise<string[]> {
    const { agentCmdOverrides, disabledTuiAgents } = this.runtime.requireStore().getSettings()
    const found = await detectInstalledAgentsWithShellPathHydration(undefined, {
      agentCmdOverrides
    })
    return found.filter((agent) => !disabledTuiAgents?.some((off) => off === agent))
  }
}
