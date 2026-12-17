import React from 'react'
import { ExternalLink, MessageSquare } from 'lucide-react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PipelineDeliveryDetail } from '../../../../shared/pipelines/pipeline-records'
import type { PipelineRelease } from '../../../../shared/pipelines/pipeline-release'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { callPipelines, usePipelineAction } from './pipeline-calls'
import { openDeliveryChat } from './pipeline-delivery-open'
import { PipelineFailure } from './PipelineFailure'
import { Risks, Verdict } from './PipelineReleaseFindings'

function progress({ status, asking, previewUrl }: PipelineRelease, t: Translate): string | null {
  switch (status) {
    case 'checking':
      if (asking) {
        return t(
          'pipelines.release.previewAsking',
          'The chat that checks the preview waits for your answer.'
        )
      }
      if (previewUrl) {
        return t(
          'pipelines.release.nowPreviewing',
          'The preview is up. Comparing it with what is live, then you are asked.'
        )
      }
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
  const { status, url, sessionId, previewUrl, before, verdict } = release
  const looks = { hostId, deliveryId: delivery.id }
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
        {previewUrl ? (
          <Button
            variant="outline"
            size="toolbar"
            onClick={() => openAppHttpLink(previewUrl, { destination: 'system' })}
          >
            <ExternalLink className="size-3.5" />
            {t('pipelines.release.openPreview', 'Open the preview')}
          </Button>
        ) : null}
        {url ? (
          <Button
            variant="outline"
            size="toolbar"
            onClick={() => openAppHttpLink(url, { destination: 'system' })}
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
      {status === 'ready' &&
      release.liveSummary &&
      !release.risks.some(({ from }) => from === 'live') ? (
        <p className="text-sm whitespace-pre-wrap text-muted-foreground select-text">
          {t('pipelines.release.liveNow', 'Live now: {{what}}', { what: release.liveSummary })}
        </p>
      ) : null}
      {status === 'ready' && release.risks.length > 0 ? <Risks risks={release.risks} /> : null}
      {release.deploySummary && status !== 'rolled_back' ? (
        <p className="text-sm whitespace-pre-wrap text-muted-foreground select-text">
          {release.deploySummary}
        </p>
      ) : null}
      {verdict ? (
        <Verdict
          {...looks}
          title={t('pipelines.release.verdict', 'Check of what went live')}
          verdict={verdict}
        />
      ) : before ? (
        <Verdict
          {...looks}
          title={t(
            'pipelines.release.previewVerdict',
            'Check of the preview, next to what is live'
          )}
          verdict={before}
        />
      ) : null}
    </section>
  )
}
