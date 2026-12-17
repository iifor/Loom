import { useCallback, useEffect, useRef, useState } from 'react'
import type { PipelineCapability } from '../../../../shared/pipelines/pipeline-capability'
import type {
  PipelineBrief,
  PipelineCollectTrial,
  PipelineConfig,
  PipelineCycle,
  PipelineCycleDetail,
  PipelineDeliveryDetail,
  PipelineSummary
} from '../../../../shared/pipelines/pipeline-records'
import type {
  PipelineDelivery,
  PipelineDeliveryFileContent
} from '../../../../shared/pipelines/pipeline-delivery'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { botErrorText } from '@/components/bots/bot-presentation'
import { callBotRpc, forEachBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'

/** A pipeline and the computer that runs it. */
export type HostedPipeline = PipelineSummary & { hostId: ExecutionHostId }

export type PipelineRead = {
  pipeline: PipelineSummary
  cycles: PipelineCycle[]
  candidates: PipelineBrief[]
  deliveries: PipelineDelivery[]
}

type Calls = {
  'pipelines.read': [{ pipelineId: string }, PipelineRead]
  'pipelines.readRound': [{ cycleId: string }, PipelineCycleDetail]
  'pipelines.create': [{ config: PipelineConfig }, { pipeline: PipelineSummary }]
  'pipelines.update': [
    { pipelineId: string; config?: PipelineConfig; paused?: boolean },
    { pipeline: PipelineSummary }
  ]
  'pipelines.delete': [{ pipelineId: string }, { ok: true }]
  'pipelines.run': [{ pipelineId: string }, { cycleId: string }]
  'pipelines.confirm': [
    { cycleId: string; briefs: { uid: string; version: number }[] },
    PipelineCycleDetail
  ]
  'pipelines.sendBack': [{ cycleId: string; comment: string }, PipelineCycleDetail]
  'pipelines.skip': [{ cycleId: string }, { ok: true }]
  'pipelines.retry': [{ cycleId: string }, { ok: true }]
  'pipelines.cancel': [{ cycleId: string }, { ok: true }]
  'pipelines.readDelivery': [{ deliveryId: string }, PipelineDeliveryDetail]
  'pipelines.readDeliveryFile': [
    { deliveryId: string; sha256: string },
    PipelineDeliveryFileContent
  ]
  'pipelines.acceptDelivery': [{ deliveryId: string; digest: string }, { ok: true }]
  'pipelines.sendBackDelivery': [{ deliveryId: string; comment: string }, { ok: true }]
  'pipelines.retryDelivery': [{ deliveryId: string }, { ok: true }]
  'pipelines.discussDelivery': [{ deliveryId: string; comment: string }, { ok: true }]
  'pipelines.dropDelivery': [{ deliveryId: string }, { ok: true }]
  'pipelines.capabilities': [
    Record<string, never>,
    { root: string; capabilities: PipelineCapability[] }
  ]
  'pipelines.tryCollect': [{ collect: PipelineConfig['collect'] }, PipelineCollectTrial]
  'pipelines.trustCapability': [{ capabilityId: string; hash: string }, { ok: true }]
  'pipelines.approveRelease': [
    { deliveryId: string; digest: string; risksAccepted: boolean },
    { ok: true }
  ]
  'pipelines.checkReleaseAgain': [{ deliveryId: string }, { ok: true }]
  'pipelines.rollBackRelease': [{ deliveryId: string }, { ok: true }]
  'pipelines.keepRelease': [{ deliveryId: string }, { ok: true }]
  'pipelines.setCredential': [
    { capabilityId: string; name: string; value: string | null },
    { ok: true }
  ]
  'pipelines.addReleaseSample': [Record<string, never>, { capabilityId: string }]
  'pipelines.addSample': [Record<string, never>, { capabilityId: string; feedbackFile: string }]
}

export function callPipelines<M extends keyof Calls>(
  hostId: ExecutionHostId,
  method: M,
  params: Calls[M][0]
): Promise<Calls[M][1]> {
  return callBotRpc<Calls[M][1]>({ hostId }, method, params)
}

/** Every connected computer's pipelines; one too old to have them lists none. */
export async function listPipelines(): Promise<HostedPipeline[]> {
  const read = await forEachBotHost(({ hostId }) =>
    callBotRpc<{ pipelines: PipelineSummary[] }>({ hostId }, 'pipelines.list', {})
  )
  return read.flatMap(({ host, value }) =>
    value.pipelines.map((pipeline) => ({ ...pipeline, hostId: host.hostId }))
  )
}

/** `load`'s latest answer, read again when a host's pipelines change. `load` must be stable. */
export function usePipelineRead<T>(
  load: () => Promise<T>,
  hostId?: ExecutionHostId
): { value: T | null; error: string | null; reload: () => Promise<void> } {
  const [state, setState] = useState<{ load: unknown; value: T | null; error: string | null }>({
    load,
    value: null,
    error: null
  })
  const latest = useRef(0)
  const reload = useCallback(async () => {
    const read = ++latest.current
    try {
      const value = await load()
      if (read === latest.current) {
        setState({ load, value, error: null })
      }
    } catch (error) {
      if (read === latest.current) {
        setState((last) => ({
          load,
          value: last.load === load ? last.value : null,
          error: botErrorText(error)
        }))
      }
    }
  }, [load])
  useEffect(() => {
    void reload()
    const stop = onBotsChanged(() => void reload(), hostId, { kinds: ['pipelines'] })
    return () => {
      latest.current += 1
      stop()
    }
  }, [reload, hostId])
  return state.load === load
    ? { value: state.value, error: state.error, reload }
    : { value: null, error: null, reload }
}

/** Null once it succeeded, else what to tell the owner. */
async function actionError(action: () => Promise<unknown>): Promise<string | null> {
  try {
    await action()
    return null
  } catch (failure) {
    return botErrorText(failure)
  }
}

/** One action at a time, its error kept until the next one starts. */
export function usePipelineAction(): {
  busy: boolean
  error: string | null
  run: (action: () => Promise<unknown>) => Promise<boolean>
} {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    const failed = await actionError(action)
    setError(failed)
    setBusy(false)
    return failed === null
  }, [])
  return { busy, error, run }
}
