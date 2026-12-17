import React, { useEffect, useState } from 'react'
import { ChevronRight, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { BreadcrumbButton } from '@/components/ui/breadcrumb-button'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { RailPage, RailPageBody, RailPageScroll } from '@/components/rail-page/RailPage'
import {
  RailPageHeader,
  RailPageMoreMenu,
  RailPagePrimaryButton,
  RailPageSecondaryButton
} from '@/components/rail-page/RailPageHeader'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useBotsEnabled } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  callPipelines,
  listPipelines,
  usePipelineAction,
  usePipelineRead,
  type HostedPipeline
} from './pipeline-calls'
import { pipelineScheduleLabel, pipelineStateLabel, pipelineWaiting } from './pipeline-copy'
import { PipelineDeleteDialog } from './PipelineDeleteDialog'
import { PipelineDeliveryView } from './PipelineDeliveryView'
import { PipelineEditor } from './PipelineEditor'
import { PipelineStageTrack } from './PipelineStageTrack'
import { PipelineView } from './PipelineView'

type Place =
  | { kind: 'list' }
  | { kind: 'new' }
  | { kind: 'pipeline' | 'edit'; hostId: ExecutionHostId; id: string }
  | { kind: 'delivery'; hostId: ExecutionHostId; id: string; deliveryId: string }

function PipelineRows({
  pipelines,
  onOpen
}: {
  pipelines: readonly HostedPipeline[]
  onOpen: (pipeline: HostedPipeline) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  return (
    <ul className="divide-y divide-border">
      {pipelines.map((pipeline) => (
        <li key={`${pipeline.hostId}:${pipeline.id}`}>
          <button
            type="button"
            onClick={() => onOpen(pipeline)}
            className="flex w-full flex-wrap items-center gap-x-6 gap-y-2 px-(--rail-page-gutter) py-3 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <span className="min-w-40 flex-1">
              <span className="block truncate text-sm font-medium">{pipeline.config.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {pipelineScheduleLabel(pipeline, t, intlLocale)}
              </span>
            </span>
            <PipelineStageTrack
              cycle={pipeline.cycle}
              {...(pipeline.config.delivery ? { delivery: pipeline.delivery } : {})}
              releases={pipeline.config.release !== null}
            />
            <span className="w-36 shrink-0 text-right text-xs text-muted-foreground">
              {pipelineStateLabel(pipeline, t)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export default function PipelinesPage(): React.JSX.Element {
  const t = useTranslate()
  const closePage = useAppStore((s) => s.closePipelinesPage)
  const botsEnabled = useBotsEnabled()
  const [place, setPlace] = useState<Place>({ kind: 'list' })
  const [deleting, setDeleting] = useState(false)
  const { value: pipelines, error: listError } = usePipelineRead(listPipelines)
  const { busy, error, run } = usePipelineAction()
  const current =
    place.kind !== 'list' && place.kind !== 'new'
      ? (pipelines?.find((entry) => entry.id === place.id && entry.hostId === place.hostId) ?? null)
      : null
  const waiting = pipelines?.reduce((total, entry) => total + pipelineWaiting(entry), 0) ?? 0

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) {
        return
      }
      const { target } = event
      if (target instanceof HTMLElement && target.closest('input, textarea, [role="dialog"]')) {
        return
      }
      if (place.kind === 'list') {
        closePage()
      } else {
        setPlace(
          place.kind === 'edit' || place.kind === 'delivery'
            ? { kind: 'pipeline', hostId: place.hostId, id: place.id }
            : { kind: 'list' }
        )
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [place, closePage])

  const title = t('pipelines.title', 'Pipelines')
  const newLabel = t('pipelines.action.new', 'New pipeline')
  const openRound = current?.cycle && current.cycle.status !== 'done'
  const callCurrent = (method: 'pipelines.run' | 'pipelines.delete') =>
    current
      ? run(() => callPipelines(current.hostId, method, { pipelineId: current.id }))
      : Promise.resolve(false)
  const problem = error ?? listError
  return (
    <RailPage as="main">
      <RailPageHeader
        title={
          place.kind === 'list' ? (
            title
          ) : (
            <span className="flex min-w-0 items-center gap-1">
              <BreadcrumbButton onClick={() => setPlace({ kind: 'list' })}>
                {title}
              </BreadcrumbButton>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              {place.kind === 'delivery' ? (
                <BreadcrumbButton
                  onClick={() => setPlace({ kind: 'pipeline', hostId: place.hostId, id: place.id })}
                >
                  {current?.config.name}
                </BreadcrumbButton>
              ) : (
                <span className="truncate">{current?.config.name ?? newLabel}</span>
              )}
            </span>
          )
        }
        close={{
          label: t('pipelines.action.close', 'Close pipelines'),
          tooltip: t('pipelines.action.close', 'Close pipelines'),
          onClose: closePage
        }}
        meta={
          place.kind === 'list' && waiting > 0
            ? t('pipelines.waiting', '{{total}} waiting for you', { total: waiting })
            : undefined
        }
        actions={
          place.kind === 'list' ? (
            <RailPagePrimaryButton
              icon={<Plus className="size-3.5" />}
              label={newLabel}
              aria-label={newLabel}
              disabled={!botsEnabled}
              onClick={() => setPlace({ kind: 'new' })}
            />
          ) : place.kind === 'pipeline' && current ? (
            <>
              <RailPageSecondaryButton
                icon={<Pencil className="size-3.5" />}
                label={t('pipelines.action.edit', 'Settings')}
                aria-label={t('pipelines.action.edit', 'Settings')}
                onClick={() => setPlace({ ...place, kind: 'edit' })}
              />
              <RailPagePrimaryButton
                icon={<Play className="size-3.5" />}
                label={t('pipelines.action.run', 'Run now')}
                aria-label={t('pipelines.action.run', 'Run now')}
                disabled={busy || Boolean(openRound)}
                onClick={() => void callCurrent('pipelines.run')}
              />
              <RailPageMoreMenu>
                {current.config.schedule ? (
                  <DropdownMenuItem
                    onSelect={() =>
                      void run(() =>
                        callPipelines(current.hostId, 'pipelines.update', {
                          pipelineId: current.id,
                          paused: !current.paused
                        })
                      )
                    }
                  >
                    {current.paused ? <Play /> : <Pause />}
                    {current.paused
                      ? t('pipelines.action.resume', 'Resume schedule')
                      : t('pipelines.action.pause', 'Pause schedule')}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
                  <Trash2 />
                  {t('pipelines.action.delete', 'Delete')}
                </DropdownMenuItem>
              </RailPageMoreMenu>
            </>
          ) : undefined
        }
      />
      <RailPageBody>
        <RailPageScroll className="scrollbar-sleek min-h-0 flex-1 overflow-auto">
          {problem ? (
            <p role="alert" className="px-(--rail-page-gutter) pt-4 text-sm text-destructive">
              {problem}
            </p>
          ) : null}
          {place.kind === 'list' && pipelines && pipelines.length > 0 ? (
            <PipelineRows
              pipelines={pipelines}
              onOpen={({ hostId, id }) => setPlace({ kind: 'pipeline', hostId, id })}
            />
          ) : null}
          {place.kind === 'list' && pipelines?.length === 0 ? (
            <div className="mx-auto max-w-md space-y-3 px-(--rail-page-gutter) py-16 text-center">
              <p className="text-sm font-medium">
                {t('pipelines.empty.title', 'Turn feedback into requirements')}
              </p>
              <p className="text-sm text-muted-foreground">
                {botsEnabled
                  ? t(
                      'pipelines.empty.body',
                      'A pipeline collects feedback, has your bots discuss it, and brings you prioritized requirements to confirm.'
                    )
                  : t('pipelines.empty.botsOff', 'Turn on Bots in Settings to use pipelines.')}
              </p>
              {botsEnabled ? (
                <Button size="sm" onClick={() => setPlace({ kind: 'new' })}>
                  <Plus />
                  {newLabel}
                </Button>
              ) : null}
            </div>
          ) : null}
          {place.kind === 'pipeline' ? (
            <PipelineView
              key={place.id}
              hostId={place.hostId}
              pipelineId={place.id}
              onOpenDelivery={(deliveryId) =>
                setPlace({ kind: 'delivery', hostId: place.hostId, id: place.id, deliveryId })
              }
            />
          ) : null}
          {place.kind === 'delivery' ? (
            <PipelineDeliveryView
              key={place.deliveryId}
              hostId={place.hostId}
              deliveryId={place.deliveryId}
            />
          ) : null}
          {place.kind === 'new' ? (
            <PipelineEditor
              hostId={ownBotHost().hostId}
              pipeline={null}
              onSaved={(id) => setPlace({ kind: 'pipeline', hostId: ownBotHost().hostId, id })}
              onCancel={() => setPlace({ kind: 'list' })}
            />
          ) : null}
          {place.kind === 'edit' && current ? (
            <PipelineEditor
              key={place.id}
              hostId={place.hostId}
              pipeline={current}
              onSaved={() => setPlace({ ...place, kind: 'pipeline' })}
              onCancel={() => setPlace({ ...place, kind: 'pipeline' })}
            />
          ) : null}
        </RailPageScroll>
      </RailPageBody>
      {deleting && current ? (
        <PipelineDeleteDialog
          name={current.config.name}
          busy={busy}
          onClose={() => setDeleting(false)}
          onDelete={async () => {
            const gone = await callCurrent('pipelines.delete')
            setDeleting(false)
            if (gone) {
              setPlace({ kind: 'list' })
            }
          }}
        />
      ) : null}
    </RailPage>
  )
}
