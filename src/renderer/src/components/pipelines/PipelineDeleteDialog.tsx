import React from 'react'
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

export function PipelineDeleteDialog({
  name,
  busy,
  onClose,
  onDelete
}: {
  name: string
  busy: boolean
  onClose: () => void
  onDelete: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="confirm" initialFocus="cancel" busy={busy}>
        <DialogHeader>
          <DialogTitle>{t('pipelines.delete.title', 'Delete "{{name}}"?', { name })}</DialogTitle>
          <DialogDescription>
            {t(
              'pipelines.delete.body',
              'Its rounds and requirements leave this page. Discussion groups and scripts stay.'
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogCancel>{t('pipelines.action.cancel', 'Cancel')}</DialogCancel>
          <Button variant="destructive" disabled={busy} onClick={() => void onDelete()}>
            {t('pipelines.action.delete', 'Delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
