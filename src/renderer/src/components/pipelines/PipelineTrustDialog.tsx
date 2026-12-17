import React from 'react'
import type { PipelineCapability } from '../../../../shared/pipelines/pipeline-capability'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import { callPipelines, usePipelineAction } from './pipeline-calls'

/** Asks the owner to run exactly this script; a changed file asks again. */
export function PipelineTrustDialog({
  hostId,
  capability,
  onClose,
  onTrusted
}: {
  hostId: ExecutionHostId
  capability: PipelineCapability
  onClose: () => void
  onTrusted: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { busy, error, run } = usePipelineAction()
  const { manifest, hash, folder } = capability
  if (!manifest || !hash) {
    return null
  }
  const trust = async (): Promise<void> => {
    const params = { capabilityId: manifest.id, hash }
    if (await run(() => callPipelines(hostId, 'pipelines.trustCapability', params))) {
      onTrusted()
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent surface="security" size="form" initialFocus="cancel" busy={busy}>
        <DialogHeader>
          <DialogTitle>
            {t('pipelines.trust.title', 'Let "{{name}}" run on this computer?', {
              name: manifest.name
            })}
          </DialogTitle>
          <DialogDescription>
            {manifest.effect === 'read'
              ? t(
                  'pipelines.trust.description',
                  "It runs with your account's access. It says it only reads, which Loom can't check. If any of its files change, Loom asks again."
                )
              : manifest.effect === 'live'
                ? t(
                    'pipelines.trust.live',
                    "It runs with your account's access and changes what is live. Loom starts it only after you approve a release, or to put the last version back. If any of its files change, Loom asks again."
                  )
                : t(
                    'pipelines.trust.writes',
                    "It runs with your account's access. It says it changes only files in its workspace, which Loom can't check. If any of its files change, Loom asks again."
                  )}
          </DialogDescription>
        </DialogHeader>
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">
              {t('pipelines.trust.folder', 'Folder')}
            </dt>
            <dd className="font-mono text-xs break-all select-text">{folder}</dd>
          </div>
          {manifest.command ? (
            <div>
              <dt className="text-xs text-muted-foreground">
                {t('pipelines.trust.command', 'Command')}
              </dt>
              <dd className="font-mono text-xs break-all select-text">
                {manifest.command.join(' ')}
              </dd>
            </div>
          ) : null}
          {manifest.rollback ? (
            <div>
              <dt className="text-xs text-muted-foreground">
                {t('pipelines.trust.rollback', 'Command that puts the last version back')}
              </dt>
              <dd className="font-mono text-xs break-all select-text">
                {manifest.rollback.join(' ')}
              </dd>
            </div>
          ) : null}
          {manifest.credentials.length > 0 ? (
            <div>
              <dt className="text-xs text-muted-foreground">
                {t('pipelines.trust.credentials', 'Credentials it gets')}
              </dt>
              <dd className="font-mono text-xs break-all select-text">
                {manifest.credentials.join(', ')}
              </dd>
            </div>
          ) : null}
        </dl>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <DialogCancel>{t('pipelines.action.cancel', 'Cancel')}</DialogCancel>
          <Button onClick={() => void trust()} disabled={busy}>
            {t('pipelines.trust.confirm', 'Trust and allow')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
