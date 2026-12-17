import React, { useState } from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PipelineRelease } from '../../../../shared/pipelines/pipeline-release'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate } from '@/i18n/use-translate'
import { callPipelines } from './pipeline-calls'

/** The decisions only a release asks for. Every risk listed needs its own yes before the button works. */
export function PipelineReleaseActions({
  hostId,
  release,
  on,
  busy,
  decide
}: {
  hostId: ExecutionHostId
  release: PipelineRelease
  /** Off once the settings no longer release anything. */
  on: boolean
  busy: boolean
  decide: (action: () => Promise<unknown>) => Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [allowed, setAllowed] = useState(false)
  const { status, digest, risks, deliveryId } = release
  if (status === 'ready' && on && digest) {
    const risky = risks.length > 0
    return (
      <>
        {risky ? (
          <label className="flex w-full items-center gap-2 text-sm">
            <Checkbox
              checked={allowed}
              onCheckedChange={(checked) => setAllowed(checked === true)}
            />
            {t('pipelines.release.allow', 'I understand, allow the changes listed above')}
          </label>
        ) : null}
        <Button
          size="toolbar"
          disabled={busy || (risky && !allowed)}
          onClick={() =>
            void decide(() =>
              callPipelines(hostId, 'pipelines.approveRelease', {
                deliveryId,
                digest,
                risksAccepted: allowed
              })
            )
          }
        >
          {t('pipelines.release.approve', 'Accept and release')}
        </Button>
      </>
    )
  }
  const stuck = status === 'stuck'
  if (!stuck && status !== 'blocked' && status !== 'failed' && status !== 'rolled_back') {
    return null
  }
  return (
    <>
      {stuck ? (
        <Button
          size="toolbar"
          disabled={busy}
          onClick={() =>
            void decide(() => callPipelines(hostId, 'pipelines.keepRelease', { deliveryId }))
          }
        >
          {t('pipelines.release.keep', 'What is live is fine')}
        </Button>
      ) : null}
      {on ? (
        <Button
          variant={stuck ? 'outline' : 'default'}
          size="toolbar"
          disabled={busy}
          onClick={() =>
            void decide(() => callPipelines(hostId, 'pipelines.checkReleaseAgain', { deliveryId }))
          }
        >
          {t('pipelines.release.again', 'Check and release again')}
        </Button>
      ) : null}
    </>
  )
}
