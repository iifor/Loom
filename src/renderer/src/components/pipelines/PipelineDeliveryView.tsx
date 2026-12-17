import React, { useCallback, useState } from 'react'
import { FolderOpen, MessageSquare, Workflow } from 'lucide-react'
import { botFailureText, type BotFailureCode } from '../../../../shared/bots/bot-failure-copy'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PipelineCapability } from '../../../../shared/pipelines/pipeline-capability'
import type { PipelineDeliveryAttempt } from '../../../../shared/pipelines/pipeline-delivery'
import type { PipelineDeliveryDetail } from '../../../../shared/pipelines/pipeline-records'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { callPipelines, usePipelineAction, usePipelineRead } from './pipeline-calls'
import { pipelineDeliveryLabel } from './pipeline-copy'
import {
  openDeliveryChat,
  openDeliveryCollaboration,
  openDeliveryWorkspace
} from './pipeline-delivery-open'
import { PipelineBriefCard } from './PipelineBriefCard'
import { PipelineDeliveryActions } from './PipelineDeliveryActions'
import { PipelineDeliveryResult } from './PipelineDeliveryResult'
import { PipelineTrustDialog } from './PipelineTrustDialog'

function OpenButtons({
  hostId,
  detail
}: {
  hostId: ExecutionHostId
  detail: PipelineDeliveryDetail
}): React.JSX.Element | null {
  const t = useTranslate()
  const { delivery } = detail
  const { error, run } = usePipelineAction()
  if (!delivery.workspace) {
    return null
  }
  const open = (opened: () => boolean | Promise<boolean>) =>
    void run(async () => {
      if (!(await opened())) {
        throw new Error(
          t('pipelines.delivery.cannotOpen', 'Its workspace or chat is no longer available.')
        )
      }
    })
  return (
    <>
      {delivery.sessionId ? (
        <>
          <Button
            variant="outline"
            size="toolbar"
            onClick={() => open(() => openDeliveryCollaboration(delivery))}
          >
            <Workflow className="size-3.5" />
            {t('pipelines.delivery.openCollaboration', 'Stages')}
          </Button>
          <Button
            variant="outline"
            size="toolbar"
            onClick={() => open(() => openDeliveryChat(hostId, delivery))}
          >
            <MessageSquare className="size-3.5" />
            {t('pipelines.delivery.openChat', 'Chat')}
          </Button>
        </>
      ) : null}
      <Button
        variant="outline"
        size="toolbar"
        onClick={() => open(() => openDeliveryWorkspace(delivery))}
      >
        <FolderOpen className="size-3.5" />
        {t('pipelines.delivery.openWorkspace', 'Workspace')}
      </Button>
      {error ? <span className="text-xs text-destructive">{error}</span> : null}
    </>
  )
}

/** Their detail is prose; any other is a script's or a program's output. */
const WRITTEN_BY_AGENT = new Set<BotFailureCode>([
  'pipelineDeliveryGaveUp',
  'pipelineDeliveryReturned'
])

function Failure({
  hostId,
  failure
}: {
  hostId: ExecutionHostId
  failure: NonNullable<PipelineDeliveryAttempt['failure']>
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
          onTrusted={() => setTrusting(null)}
        />
      ) : null}
    </div>
  )
}

function EarlierAttempts({ attempts }: { attempts: readonly PipelineDeliveryAttempt[] }) {
  const t = useTranslate()
  const time = new Intl.DateTimeFormat(useIntlLocale(), { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">{t('pipelines.delivery.attempts', 'Attempts')}</h2>
      <ol className="divide-y divide-border rounded-lg border border-border text-sm">
        {attempts.toReversed().map((attempt) => (
          <li key={attempt.number} className="space-y-1 px-3 py-2">
            <div className="flex items-baseline gap-3">
              <span className="text-muted-foreground tabular-nums">#{attempt.number}</span>
              <span className="min-w-0 flex-1 truncate">
                {attempt.failure
                  ? botFailureText(attempt.failure.failure, t)
                  : (attempt.result?.summary ??
                    (attempt.endedAt === null
                      ? t('pipelines.delivery.working', 'In progress')
                      : t('pipelines.delivery.stopped', 'Stopped')))}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {time.format(attempt.startedAt)}
              </span>
            </div>
            {attempt.comment ? (
              <p className="text-xs whitespace-pre-wrap text-muted-foreground">
                {t('pipelines.delivery.youAsked', 'You asked: {{comment}}', {
                  comment: attempt.comment
                })}
              </p>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  )
}

/** One confirmed requirement being carried out, and the owner's decision on what came of it. */
export function PipelineDeliveryView({
  hostId,
  deliveryId
}: {
  hostId: ExecutionHostId
  deliveryId: string
}): React.JSX.Element {
  const t = useTranslate()
  const clock = new Intl.DateTimeFormat(useIntlLocale(), { dateStyle: 'short', timeStyle: 'short' })
  const load = useCallback(
    () => callPipelines(hostId, 'pipelines.readDelivery', { deliveryId }),
    [hostId, deliveryId]
  )
  const { value: detail, error } = usePipelineRead(load, hostId)
  const latest = detail?.attempts.at(-1)
  const delivery = detail?.delivery
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-(--rail-page-gutter) py-6">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {detail && delivery ? (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="min-w-0">
              <h1 className="text-sm font-semibold [overflow-wrap:anywhere]">{delivery.title}</h1>
              <p className="text-xs text-muted-foreground">
                {t('pipelines.delivery.facts', 'Requirement #{{number}} v{{version}}', {
                  number: delivery.briefNumber,
                  version: delivery.briefVersion
                })}
                {' · '}
                {pipelineDeliveryLabel(delivery, t)}
              </p>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <OpenButtons hostId={hostId} detail={detail} />
            </div>
          </div>
          {delivery.status === 'working' ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              {detail.asking ? null : <LoadingSpinner className="size-3.5" />}
              {detail.asking ? (
                <span className="font-medium text-foreground">
                  {t('pipelines.delivery.asking', 'Its chat waits for your answer.')}
                </span>
              ) : (
                t('pipelines.delivery.until', 'Agents are working on it, until {{time}} at most.', {
                  time: delivery.deadlineAt === null ? '' : clock.format(delivery.deadlineAt)
                })
              )}
            </p>
          ) : null}
          {(delivery.status === 'failed' || delivery.status === 'returned') && latest?.failure ? (
            <Failure hostId={hostId} failure={latest.failure} />
          ) : null}
          {(delivery.status === 'confirming' || delivery.status === 'accepted') &&
          latest?.result ? (
            <PipelineDeliveryResult
              hostId={hostId}
              deliveryId={deliveryId}
              result={latest.result}
              acceptance={detail.brief.content.acceptance}
            />
          ) : null}
          {delivery.status === 'accepted' && latest?.result?.code ? (
            <p className="text-sm text-muted-foreground">
              {t(
                'pipelines.delivery.acceptedCode',
                'The changes are on the workspace branch. Merging and releasing them is up to you.'
              )}
            </p>
          ) : null}
          <PipelineDeliveryActions
            key={`${delivery.status}:${delivery.attempt}`}
            hostId={hostId}
            detail={detail}
          />
          <ul>
            <PipelineBriefCard brief={detail.brief} others={[]} defaultOpen={false} />
          </ul>
          {detail.attempts.length > 1 ? <EarlierAttempts attempts={detail.attempts} /> : null}
        </>
      ) : null}
    </div>
  )
}
