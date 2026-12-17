import React, { useState } from 'react'
import { botFailureText, type BotFailureCode } from '../../../../shared/bots/bot-failure-copy'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PipelineCapability } from '../../../../shared/pipelines/pipeline-capability'
import type { PipelineDeliveryFailure } from '../../../../shared/pipelines/pipeline-delivery'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { callPipelines, usePipelineAction } from './pipeline-calls'
import { PipelineTrustDialog } from './PipelineTrustDialog'

/** Their detail is prose; any other is a script's or a program's output. */
const WRITTEN_BY_AGENT = new Set<BotFailureCode>([
  'pipelineDeliveryGaveUp',
  'pipelineDeliveryReturned',
  'pipelineReleaseRefused',
  'pipelineReleaseNothingLive',
  'pipelineReleaseUnchecked',
  'pipelineReleaseBroken'
])

/** Why a step stopped, and the script to trust when that is what stopped it. */
export function PipelineFailure({
  hostId,
  failure,
  onTrusted
}: {
  hostId: ExecutionHostId
  failure: PipelineDeliveryFailure
  /** Goes on with what the missing trust had stopped. */
  onTrusted?: () => Promise<unknown>
}): React.JSX.Element {
  const t = useTranslate()
  const [trusting, setTrusting] = useState<PipelineCapability | null>(null)
  const { error, run } = usePipelineAction()
  const { code, params } = failure.failure
  const review = () =>
    run(async () => {
      const { capabilities } = await callPipelines(hostId, 'pipelines.capabilities', {})
      setTrusting(capabilities.find((entry) => entry.manifest?.name === params?.capability) ?? null)
    })
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <p
        className={cn(
          'text-sm font-medium',
          code !== 'pipelineDeliveryReturned' && 'text-destructive'
        )}
      >
        {botFailureText(failure.failure, t)}
      </p>
      {failure.detail ? (
        <div
          className={cn(
            'scrollbar-sleek max-h-48 overflow-auto whitespace-pre-wrap text-muted-foreground select-text',
            WRITTEN_BY_AGENT.has(code) ? 'text-sm' : 'font-mono text-xs'
          )}
        >
          {failure.detail}
        </div>
      ) : null}
      {code === 'pipelineCapabilityUntrusted' ? (
        <Button variant="outline" size="toolbar" onClick={() => void review()}>
          {t('pipelines.trust.review', 'Check the script')}
        </Button>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {trusting ? (
        <PipelineTrustDialog
          hostId={hostId}
          capability={trusting}
          onClose={() => setTrusting(null)}
          onTrusted={() => {
            setTrusting(null)
            if (onTrusted) {
              void run(onTrusted)
            }
          }}
        />
      ) : null}
    </div>
  )
}
