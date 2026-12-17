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
import { PipelineCredentialSet } from '../../../../shared/pipelines/pipeline-release'
import { runtimePipelines } from '../../../pipelines/pipeline-runtime'
import { addPipelineReleaseSample } from '../../../pipelines/pipeline-release-sample'
import { addPipelineSample } from '../../../pipelines/pipeline-sample'
import { defineMethod } from '../core'
import { OWNER_ONLY, requireOwner } from './pipeline-owner'
import { PIPELINE_DELIVERY_METHODS } from './pipeline-deliveries'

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
  ...PIPELINE_DELIVERY_METHODS,
  defineMethod({
    name: 'pipelines.setCredential',
    ...OWNER_ONLY,
    params: PipelineCredentialSet,
    handler: async ({ capabilityId, name, value }, context) => {
      requireOwner(context)
      await (await runtimePipelines(context.runtime)).setCredential(capabilityId, name, value)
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
  }),
  defineMethod({
    name: 'pipelines.addReleaseSample',
    ...OWNER_ONLY,
    params: null,
    handler: async (_params, context) => {
      requireOwner(context)
      const { root } = await (await runtimePipelines(context.runtime)).capabilities()
      return addPipelineReleaseSample(root)
    }
  })
] as const
