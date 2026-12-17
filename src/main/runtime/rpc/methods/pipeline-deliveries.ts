import {
  PipelineDeliveryAccept,
  PipelineDeliveryComment,
  PipelineDeliveryFileRead,
  PipelineDeliveryTarget
} from '../../../../shared/pipelines/pipeline-delivery'
import { PipelineReleaseApprove } from '../../../../shared/pipelines/pipeline-release'
import { runtimePipelines } from '../../../pipelines/pipeline-runtime'
import { defineMethod } from '../core'
import { OWNER_ONLY, requireOwner } from './pipeline-owner'

/** Carrying requirements out and releasing them. */
export const PIPELINE_DELIVERY_METHODS = [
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
    name: 'pipelines.approveRelease',
    ...OWNER_ONLY,
    params: PipelineReleaseApprove,
    handler: async (params, context) => {
      const by = requireOwner(context)
      const { desk } = await runtimePipelines(context.runtime)
      await desk.approveRelease(params.deliveryId, params.digest, params.risksAccepted, by)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.checkReleaseAgain',
    ...OWNER_ONLY,
    params: PipelineDeliveryTarget,
    handler: async (params, context) => {
      const by = requireOwner(context)
      const { desk } = await runtimePipelines(context.runtime)
      desk.checkAgain(params.deliveryId, by)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.rollBackRelease',
    ...OWNER_ONLY,
    params: PipelineDeliveryTarget,
    handler: async (params, context) => {
      const by = requireOwner(context)
      const { desk } = await runtimePipelines(context.runtime)
      await desk.rollBack(params.deliveryId, by)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'pipelines.keepRelease',
    ...OWNER_ONLY,
    params: PipelineDeliveryTarget,
    handler: async (params, context) => {
      const by = requireOwner(context)
      const { desk } = await runtimePipelines(context.runtime)
      desk.keep(params.deliveryId, by)
      return { ok: true }
    }
  })
] as const
