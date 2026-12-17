import {
  PipelineConfirm,
  PipelineCreate,
  PipelineCycleTarget,
  PipelineSendBack,
  PipelineTarget,
  PipelineTrust,
  PipelineTryCollect,
  PipelineUpdate
} from '../../../../shared/pipelines/pipeline-records'
import {
  PipelineDeliveryAccept,
  PipelineDeliveryComment,
  PipelineDeliveryFileRead,
  PipelineDeliveryTarget
} from '../../../../shared/pipelines/pipeline-delivery'
import { runtimePipelines } from '../../../pipelines/pipeline-runtime'
import { addPipelineSample } from '../../../pipelines/pipeline-sample'
import { defineMethod, type RpcContext } from '../core'

/** Pipelines answer only to their human owner: an agent or the CLI may neither set one up nor decide. */
function requireOwner(context: Pick<RpcContext, 'caller'>): string {
  const kind = context.caller?.kind
  if (kind === 'desktop' || kind === 'paired-device') {
    return kind
  }
  throw new Error('Only the owner can do this, in the Pipelines page.')
}

const OWNER_ONLY = { permission: 'workspace', share: 'not-shared' } as const

export const PIPELINE_METHODS = [
  defineMethod({
    name: 'pipelines.list',
    ...OWNER_ONLY,
    params: null,
    handler: async (_params, context) => {
      requireOwner(context)
      return { pipelines: (await runtimePipelines(context.runtime)).list() }
    }
  }),
  defineMethod({
    name: 'pipelines.read',
    ...OWNER_ONLY,
    params: PipelineTarget,
    handler: async (params, context) => {
      requireOwner(context)
      return (await runtimePipelines(context.runtime)).read(params.pipelineId)
    }
  }),
  defineMethod({
    name: 'pipelines.readRound',
    ...OWNER_ONLY,
    params: PipelineCycleTarget,
    handler: async (params, context) => {
      requireOwner(context)
      return (await runtimePipelines(context.runtime)).readCycle(params.cycleId)
    }
  }),
  defineMethod({
    name: 'pipelines.create',
    ...OWNER_ONLY,
    params: PipelineCreate,
    handler: async (params, context) => {
      requireOwner(context)
      return { pipeline: await (await runtimePipelines(context.runtime)).create(params.config) }
    }
  }),
  defineMethod({
    name: 'pipelines.update',
    ...OWNER_ONLY,
    params: PipelineUpdate,
    handler: async ({ pipelineId, ...changes }, context) => {
      requireOwner(context)
      return {
        pipeline: await (await runtimePipelines(context.runtime)).update(pipelineId, changes)
      }
    }
  }),
  defineMethod({
    name: 'pipelines.delete',
    ...OWNER_ONLY,
    params: PipelineTarget,
    handler: async (params, context) => {
      requireOwner(context)
      ;(await runtimePipelines(context.runtime)).delete(params.pipelineId)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.run',
    ...OWNER_ONLY,
    params: PipelineTarget,
    handler: async (params, context) => {
      requireOwner(context)
      return { cycleId: (await runtimePipelines(context.runtime)).run(params.pipelineId).id }
    }
  }),
  defineMethod({
    name: 'pipelines.confirm',
    ...OWNER_ONLY,
    params: PipelineConfirm,
    handler: async (params, context) => {
      const by = requireOwner(context)
      return (await runtimePipelines(context.runtime)).confirm(params.cycleId, params.briefs, by)
    }
  }),
  defineMethod({
    name: 'pipelines.sendBack',
    ...OWNER_ONLY,
    params: PipelineSendBack,
    handler: async (params, context) => {
      const by = requireOwner(context)
      return (await runtimePipelines(context.runtime)).sendBack(params.cycleId, params.comment, by)
    }
  }),
  defineMethod({
    name: 'pipelines.skip',
    ...OWNER_ONLY,
    params: PipelineCycleTarget,
    handler: async (params, context) => {
      const by = requireOwner(context)
      ;(await runtimePipelines(context.runtime)).skip(params.cycleId, by)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.retry',
    ...OWNER_ONLY,
    params: PipelineCycleTarget,
    handler: async (params, context) => {
      requireOwner(context)
      ;(await runtimePipelines(context.runtime)).retry(params.cycleId)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.cancel',
    ...OWNER_ONLY,
    params: PipelineCycleTarget,
    handler: async (params, context) => {
      const by = requireOwner(context)
      await (await runtimePipelines(context.runtime)).cancel(params.cycleId, by)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.readDelivery',
    ...OWNER_ONLY,
    params: PipelineDeliveryTarget,
    handler: async (params, context) => {
      requireOwner(context)
      const { desk } = await runtimePipelines(context.runtime)
      return desk.read(params.deliveryId)
    }
  }),
  defineMethod({
    name: 'pipelines.readDeliveryFile',
    ...OWNER_ONLY,
    params: PipelineDeliveryFileRead,
    handler: async (params, context) => {
      requireOwner(context)
      const { desk } = await runtimePipelines(context.runtime)
      return desk.readFile(params.deliveryId, params.sha256)
    }
  }),
  defineMethod({
    name: 'pipelines.acceptDelivery',
    ...OWNER_ONLY,
    params: PipelineDeliveryAccept,
    handler: async (params, context) => {
      const by = requireOwner(context)
      const { desk } = await runtimePipelines(context.runtime)
      await desk.accept(params.deliveryId, params.digest, by)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.sendBackDelivery',
    ...OWNER_ONLY,
    params: PipelineDeliveryComment,
    handler: async (params, context) => {
      const by = requireOwner(context)
      const { desk } = await runtimePipelines(context.runtime)
      desk.requeue(params.deliveryId, params.comment, by)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.retryDelivery',
    ...OWNER_ONLY,
    params: PipelineDeliveryTarget,
    handler: async (params, context) => {
      const by = requireOwner(context)
      const { desk } = await runtimePipelines(context.runtime)
      desk.requeue(params.deliveryId, null, by)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.discussDelivery',
    ...OWNER_ONLY,
    params: PipelineDeliveryComment,
    handler: async (params, context) => {
      const by = requireOwner(context)
      const { desk } = await runtimePipelines(context.runtime)
      await desk.discuss(params.deliveryId, params.comment, by)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.dropDelivery',
    ...OWNER_ONLY,
    params: PipelineDeliveryTarget,
    handler: async (params, context) => {
      const by = requireOwner(context)
      const { desk } = await runtimePipelines(context.runtime)
      await desk.drop(params.deliveryId, by)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.capabilities',
    ...OWNER_ONLY,
    params: null,
    handler: async (_params, context) => {
      requireOwner(context)
      return (await runtimePipelines(context.runtime)).capabilities()
    }
  }),
  defineMethod({
    name: 'pipelines.tryCollect',
    ...OWNER_ONLY,
    params: PipelineTryCollect,
    handler: async (params, context) => {
      requireOwner(context)
      return (await runtimePipelines(context.runtime)).tryCollect(params.collect)
    }
  }),
  defineMethod({
    name: 'pipelines.trustCapability',
    ...OWNER_ONLY,
    params: PipelineTrust,
    handler: async (params, context) => {
      requireOwner(context)
      await (await runtimePipelines(context.runtime)).trust(params.capabilityId, params.hash)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.addSample',
    ...OWNER_ONLY,
    params: null,
    handler: async (_params, context) => {
      requireOwner(context)
      const { root } = await (await runtimePipelines(context.runtime)).capabilities()
      return addPipelineSample(root)
    }
  })
] as const
