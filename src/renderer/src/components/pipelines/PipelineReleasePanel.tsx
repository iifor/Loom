import React from 'react'
import { ExternalLink, MessageSquare, TriangleAlert } from 'lucide-react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PipelineDeliveryDetail } from '../../../../shared/pipelines/pipeline-records'
import type {
  PipelineRelease,
  PipelineReleaseRisk,
  PipelineReleaseVerdict
} from '../../../../shared/pipelines/pipeline-release'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { callPipelines, usePipelineAction } from './pipeline-calls'
import { openDeliveryChat } from './pipeline-delivery-open'
import { isPipelineImage, PipelineFileButton, PipelineFileThumbnail } from './PipelineDeliveryFile'
import { OutcomeIcon } from './PipelineDeliveryResult'
import { PipelineFailure } from './PipelineFailure'

function progress({ status, asking }: PipelineRelease, t: Translate): string | null {
  switch (status) {
    case 'checking':
      return t(
        'pipelines.release.nowChecking',
        'Checking before release. You are asked after this.'
      )
    case 'releasing':
      return t('pipelines.release.nowReleasing', 'Releasing.')
    case 'verifying':
      return asking
        ? t('pipelines.release.asking', 'The chat that checks what is live waits for your answer.')
        : t('pipelines.release.nowVerifying', 'It is live. Checking it now.')
    case 'rolling_back':
      return t('pipelines.release.nowRollingBack', 'Putting the last version back.')
    case 'ready':
    case 'blocked':
    case 'released':
    case 'rolled_back':
    case 'failed':
    case 'stuck':
    case 'canceled':
      return null
  }
}

function Risks({ risks }: { risks: readonly PipelineReleaseRisk[] }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <p className="flex items-center gap-2 text-sm font-medium">
        <TriangleAlert className="size-4 shrink-0" />
        {t('pipelines.release.risks', 'Releasing this does things that may be hard to undo')}
      </p>
      <ul className="space-y-3">
        {risks.map((risk) => (
          <li key={JSON.stringify(risk)} className="space-y-1 text-sm">
            {risk.from === 'script' ? (
              <>
                <p>{risk.title}</p>
                {risk.detail ? (
                  <p className="whitespace-pre-wrap text-muted-foreground">{risk.detail}</p>
                ) : null}
                <p className="whitespace-pre-wrap text-muted-foreground">
                  {risk.undo
                    ? t('pipelines.release.undo', 'To undo: {{how}}', { how: risk.undo })
                    : t('pipelines.release.noUndo', 'The check does not say how to undo it.')}
                </p>
              </>
            ) : (
              <>
                <p>{t('pipelines.release.foundByLoom', 'Loom found this in the code changes')}</p>
                <pre className="scrollbar-sleek max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap text-muted-foreground select-text">
                  {risk.found.join('\n')}
                </pre>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Verdict({
  hostId,
  deliveryId,
  verdict
}: {
  hostId: ExecutionHostId
  deliveryId: string
  verdict: PipelineReleaseVerdict
}): React.JSX.Element {
  const t = useTranslate()
  const source = { hostId, deliveryId }
  const pictures = verdict.evidence.filter(isPipelineImage).slice(0, 4)
  const others = verdict.evidence.filter((file) => !pictures.includes(file))
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">
        {t('pipelines.release.verdict', 'Check of what went live')}
      </h2>
      {verdict.summary ? (
        <p className="text-sm whitespace-pre-wrap select-text">{verdict.summary}</p>
      ) : null}
      {verdict.checks.length > 0 ? (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {verdict.checks.map((check) => (
            <li key={JSON.stringify(check)} className="flex gap-2.5 px-3 py-2.5 text-sm">
              <OutcomeIcon outcome={check.outcome} />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="[overflow-wrap:anywhere]">{check.text}</p>
                {check.note ? (
                  <p className="text-xs whitespace-pre-wrap text-muted-foreground">{check.note}</p>
                ) : null}
                {check.outcome === 'unchecked' ? (
                  <p className="text-xs font-medium">
                    {t('pipelines.result.unchecked', 'Check this one yourself')}
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {pictures.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 @min-[40rem]/rail-page:grid-cols-4">
          {pictures.map((file) => (
            <PipelineFileThumbnail key={file.sha256} {...source} file={file} whole={false} />
          ))}
        </ul>
      ) : null}
      {others.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {others.map((file) => (
            <PipelineFileButton key={file.path} {...source} file={file} />
          ))}
        </div>
      ) : null}
    </section>
  )
}

/** Where putting this result live stands, and everything its owner should read before deciding. */
export function PipelineReleasePanel({
  hostId,
  detail
}: {
  hostId: ExecutionHostId
  detail: PipelineDeliveryDetail
}): React.JSX.Element | null {
  const t = useTranslate()
  const clock = new Intl.DateTimeFormat(useIntlLocale(), { dateStyle: 'short', timeStyle: 'short' })
  const { error, run } = usePipelineAction()
  const { release, delivery } = detail
  if (!release || delivery.status === 'returned' || delivery.status === 'dropped') {
    return null
  }
  const { status, url, sessionId } = release
  const doing = progress(release, t)
  const openChat = () =>
    run(async () => {
      if (!(await openDeliveryChat(hostId, { ...delivery, sessionId }))) {
        throw new Error(
          t('pipelines.delivery.cannotOpen', 'Its workspace or chat is no longer available.')
        )
      }
    })
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold">{t('pipelines.stage.release', 'Release')}</h2>
        {sessionId ? (
          <Button variant="outline" size="toolbar" onClick={() => void openChat()}>
            <MessageSquare className="size-3.5" />
            {t('pipelines.release.openChat', 'Check chat')}
          </Button>
        ) : null}
        {url ? (
          <Button
            variant="outline"
            size="toolbar"
            onClick={() => void run(() => window.api.shell.openUrl(url))}
          >
            <ExternalLink className="size-3.5" />
            {t('pipelines.release.openLive', 'Open it live')}
          </Button>
        ) : null}
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {doing ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          {release.asking ? null : <LoadingSpinner className="size-3.5" />}
          {doing}
        </p>
      ) : null}
      {status === 'released' && release.releasedAt !== null ? (
        <p className="text-sm">
          {t('pipelines.release.releasedAt', 'Went live {{time}}.', {
            time: clock.format(release.releasedAt)
          })}
          {release.verdict
            ? null
            : ` ${t('pipelines.release.notVerified', 'It was not checked afterwards.')}`}
        </p>
      ) : null}
      {status === 'rolled_back' ? (
        <p className="text-sm">
          {t(
            'pipelines.release.rolledBackBody',
            'The script reports the last version is back. This result is not live.'
          )}
        </p>
      ) : null}
      {release.failure ? (
        <PipelineFailure
          hostId={hostId}
          failure={release.failure}
          {...(status === 'blocked'
            ? {
                onTrusted: () =>
                  callPipelines(hostId, 'pipelines.checkReleaseAgain', { deliveryId: delivery.id })
              }
            : {})}
        />
      ) : null}
      {status === 'ready' && release.checkSummary ? (
        <p className="text-sm whitespace-pre-wrap select-text">{release.checkSummary}</p>
      ) : null}
      {status === 'ready' && release.risks.length > 0 ? <Risks risks={release.risks} /> : null}
      {release.deploySummary && status !== 'rolled_back' ? (
        <p className="text-sm whitespace-pre-wrap text-muted-foreground select-text">
          {release.deploySummary}
        </p>
      ) : null}
      {release.verdict ? (
        <Verdict hostId={hostId} deliveryId={delivery.id} verdict={release.verdict} />
      ) : null}
    </section>
  )
}
