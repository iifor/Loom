import React, { useState } from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PipelineDeliveryDetail } from '../../../../shared/pipelines/pipeline-records'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { callPipelines, usePipelineAction } from './pipeline-calls'
import { PipelineReleaseActions } from './PipelineReleaseActions'

type Asking = 'sendBack' | 'discuss' | 'drop' | 'rollback'

/** What the owner may decide where the work stands; a decision that needs words asks for them. */
export function PipelineDeliveryActions({
  hostId,
  detail
}: {
  hostId: ExecutionHostId
  detail: PipelineDeliveryDetail
}): React.JSX.Element | null {
  const t = useTranslate()
  const { delivery, attempts, pipeline, release } = detail
  const { id: deliveryId, status } = delivery
  const releases = pipeline.config.delivery !== null && pipeline.config.release !== null
  const [asking, setAsking] = useState<Asking | null>(null)
  const [comment, setComment] = useState('')
  const { busy, error, run } = usePipelineAction()
  const over = status === 'accepted' || status === 'returned' || status === 'dropped'
  const canRollBack =
    release?.canRollBack === true && (status === 'accepted' || status === 'failed')
  if (over && !canRollBack) {
    return null
  }
  const digest = status === 'confirming' && !releases ? attempts.at(-1)?.result?.digest : undefined
  const decide = async (action: () => Promise<unknown>): Promise<void> => {
    if (await run(action)) {
      setAsking(null)
      setComment('')
    }
  }
  const prompt =
    asking === 'discuss'
      ? t('pipelines.delivery.discussComment', 'What should change in the requirement')
      : t('pipelines.delivery.sendBackComment', 'What to fix; the requirement stays the same')
  const send = () =>
    decide(() =>
      callPipelines(
        hostId,
        asking === 'discuss' ? 'pipelines.discussDelivery' : 'pipelines.sendBackDelivery',
        { deliveryId, comment: comment.trim() }
      )
    )
  const cancel = (
    <Button variant="ghost" size="toolbar" onClick={() => setAsking(null)}>
      {t('pipelines.action.cancel', 'Cancel')}
    </Button>
  )
  return (
    <div className="space-y-2">
      {asking === 'sendBack' || asking === 'discuss' ? (
        <>
          <Textarea
            autoFocus
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            aria-label={prompt}
            placeholder={prompt}
          />
          <div className="flex items-center gap-2">
            <Button
              size="toolbar"
              disabled={busy || comment.trim() === ''}
              onClick={() => void send()}
            >
              {asking === 'discuss'
                ? t('pipelines.round.sendBackNow', 'Discuss again')
                : t('pipelines.delivery.sendBack', 'Send back to fix')}
            </Button>
            {cancel}
          </div>
        </>
      ) : null}
      {asking === 'drop' ? (
        <>
          <p className="text-sm">
            {t(
              'pipelines.delivery.dropBody',
              'Give up this requirement? Running agents stop. Its workspace and files stay.'
            )}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="destructive"
              size="toolbar"
              disabled={busy}
              onClick={() =>
                void decide(() => callPipelines(hostId, 'pipelines.dropDelivery', { deliveryId }))
              }
            >
              {t('pipelines.delivery.drop', 'Give up')}
            </Button>
            {cancel}
          </div>
        </>
      ) : null}
      {asking === 'rollback' ? (
        <>
          <p className="text-sm">
            {t(
              'pipelines.release.rollbackBody',
              'Put back the version that was live before this? The script decides what it can restore; changed data may not come back.'
            )}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="destructive"
              size="toolbar"
              disabled={busy}
              onClick={() =>
                void decide(() =>
                  callPipelines(hostId, 'pipelines.rollBackRelease', { deliveryId })
                )
              }
            >
              {t('pipelines.release.rollback', 'Roll back')}
            </Button>
            {cancel}
          </div>
        </>
      ) : null}
      {asking === null ? (
        <div className="flex flex-wrap items-center gap-2">
          {digest ? (
            <Button
              size="toolbar"
              disabled={busy}
              onClick={() =>
                void decide(() =>
                  callPipelines(hostId, 'pipelines.acceptDelivery', { deliveryId, digest })
                )
              }
            >
              {t('pipelines.delivery.accept', 'Accept the result')}
            </Button>
          ) : null}
          {release && !over ? (
            <PipelineReleaseActions
              hostId={hostId}
              release={release}
              on={releases}
              busy={busy}
              decide={decide}
            />
          ) : null}
          {canRollBack ? (
            <Button
              variant="outline"
              size="toolbar"
              disabled={busy}
              onClick={() => setAsking('rollback')}
            >
              {t('pipelines.release.rollback', 'Roll back')}
            </Button>
          ) : null}
          {status === 'failed' && !release ? (
            <Button
              size="toolbar"
              disabled={busy}
              onClick={() =>
                void decide(() => callPipelines(hostId, 'pipelines.retryDelivery', { deliveryId }))
              }
            >
              {t('pipelines.round.retry', 'Try again')}
            </Button>
          ) : null}
          {status === 'confirming' || (status === 'failed' && release) ? (
            <Button
              variant="outline"
              size="toolbar"
              disabled={busy}
              onClick={() => setAsking('sendBack')}
            >
              {t('pipelines.delivery.sendBack', 'Send back to fix')}
            </Button>
          ) : null}
          {over ? null : (
            <>
              {' '}
              <Button
                variant="outline"
                size="toolbar"
                disabled={busy}
                onClick={() => setAsking('discuss')}
              >
                {t('pipelines.delivery.discuss', 'Change the requirement')}
              </Button>
              <Button
                variant="ghost"
                size="toolbar"
                disabled={busy}
                onClick={() => setAsking('drop')}
              >
                {t('pipelines.delivery.drop', 'Give up')}
              </Button>
            </>
          )}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
