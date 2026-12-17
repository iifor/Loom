import React, { useCallback, useState } from 'react'
import { FileText } from 'lucide-react'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PipelineDeliveryFile } from '../../../../shared/pipelines/pipeline-delivery'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { callPipelines, usePipelineRead } from './pipeline-calls'

type Source = { hostId: ExecutionHostId; deliveryId: string; file: PipelineDeliveryFile }

const fileLabel = (file: PipelineDeliveryFile): string =>
  file.title || (file.name.split('/').at(-1) ?? file.name)

export const isPipelineImage = (file: PipelineDeliveryFile): boolean =>
  /\.(png|jpe?g|gif|webp|svg)$/i.test(file.name)

function useContent({ hostId, deliveryId, file }: Source) {
  const { sha256 } = file
  const load = useCallback(
    () => callPipelines(hostId, 'pipelines.readDeliveryFile', { deliveryId, sha256 }),
    [hostId, deliveryId, sha256]
  )
  return usePipelineRead(load, hostId)
}

function FileDialog({ onClose, ...source }: Source & { onClose: () => void }): React.JSX.Element {
  const t = useTranslate()
  const { value, error } = useContent(source)
  const { file, hostId } = source
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{fileLabel(file)}</DialogTitle>
          <DialogDescription className="break-all select-text">{file.path}</DialogDescription>
        </DialogHeader>
        {value?.kind === 'image' ? (
          <img
            src={value.dataUrl}
            alt={fileLabel(file)}
            className="mx-auto max-h-[70vh] rounded-md border border-border object-contain"
          />
        ) : null}
        {value?.kind === 'text' ? (
          <pre className="scrollbar-sleek max-h-[70vh] overflow-auto rounded-md border border-border p-3 font-mono text-xs whitespace-pre-wrap select-text">
            {value.text}
          </pre>
        ) : null}
        {value?.kind === 'other' ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'pipelines.file.noPreview',
              'No preview: the file is too big, of another kind, or changed after it was checked.'
            )}
          </p>
        ) : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {hostId === LOCAL_EXECUTION_HOST_ID ? (
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void window.api.shell.openPath(file.path, LOCAL_EXECUTION_HOST_ID)}
            >
              {t('pipelines.file.openOutside', 'Open in its app')}
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/** A file named in a result; opens what was checked. */
export function PipelineFileButton(source: Source): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        variant="outline"
        size="xs"
        className="max-w-60"
        title={source.file.name}
        onClick={() => setOpen(true)}
      >
        <FileText className="size-3.5" />
        <span className="truncate">{fileLabel(source.file)}</span>
      </Button>
      {open ? <FileDialog {...source} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

export function PipelineFileThumbnail({
  whole,
  ...source
}: Source & {
  /** Shows all of the picture, as a finished one needs; a screenshot reads better from its top. */
  whole: boolean
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const { value } = useContent(source)
  if (value?.kind !== 'image') {
    return null
  }
  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="block w-full overflow-hidden rounded-lg border border-border outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <img
          src={value.dataUrl}
          alt={fileLabel(source.file)}
          className={cn(
            'h-44 w-full bg-muted',
            whole ? 'object-contain' : 'object-cover object-top'
          )}
        />
      </button>
      <p className="mt-1 truncate text-xs text-muted-foreground">{fileLabel(source.file)}</p>
      {open ? <FileDialog {...source} onClose={() => setOpen(false)} /> : null}
    </li>
  )
}
