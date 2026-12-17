import React, { useCallback, useState } from 'react'
import { MessagesSquare } from 'lucide-react'
import { botFailureText } from '../../../../shared/bots/bot-failure-copy'
import type { PipelineCapability } from '../../../../shared/pipelines/pipeline-capability'
import type {
  PipelineCycleDetail,
  PipelineMaterial
} from '../../../../shared/pipelines/pipeline-records'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { openBotGroupRoom } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botGroupRoomLabel } from '@/lib/bot-group-room-label'
import { callPipelines, usePipelineAction, usePipelineRead } from './pipeline-calls'
import { PipelineBriefCard } from './PipelineBriefCard'
import { PipelineStageTrack } from './PipelineStageTrack'
import { PipelineTrustDialog } from './PipelineTrustDialog'

function Materials({ materials }: { materials: readonly PipelineMaterial[] }): React.JSX.Element {
  return (
    <ol className="space-y-2 rounded-lg border border-border p-3 text-sm">
      {materials.map((item) => (
        <li key={item.number} className="flex gap-2">
          <span className="w-8 shrink-0 text-right text-muted-foreground tabular-nums">
            #{item.number}
          </span>
          <div className="min-w-0 [overflow-wrap:anywhere]">
            {item.title ? <div className="font-medium">{item.title}</div> : null}
            <div className="line-clamp-4 whitespace-pre-wrap text-muted-foreground">
              {item.text}
            </div>
          </div>
        </li>
      ))}
    </ol>
  )
}

function OpenDiscussionButton({
  hostId,
  cycle
}: {
  hostId: ExecutionHostId
  cycle: PipelineCycleDetail['cycle']
}): React.JSX.Element | null {
  const t = useTranslate()
  const group = useBotGroups().find(
    (entry) => entry.id === cycle.groupId && entry.hostId === hostId
  )
  const { error, run } = usePipelineAction()
  if (!group) {
    return null
  }
  const roomId = cycle.threadId ?? group.id
  return (
    <>
      <Button
        variant="outline"
        size="toolbar"
        onClick={() =>
          void run(() => openBotGroupRoom(group, roomId, botGroupRoomLabel(group, roomId)))
        }
      >
        <MessagesSquare className="size-3.5" />
        {t('pipelines.round.openDiscussion', 'Open discussion')}
      </Button>
      {error ? <span className="text-xs text-destructive">{error}</span> : null}
    </>
  )
}

function FailedRound({
  hostId,
  detail,
  busy,
  onRetry,
  onGiveUp
}: {
  hostId: ExecutionHostId
  detail: PipelineCycleDetail
  busy: boolean
  onRetry: () => void
  onGiveUp: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [trusting, setTrusting] = useState<PipelineCapability | null>(null)
  const { error, run } = usePipelineAction()
  const { failure } = detail.cycle
  if (!failure) {
    return null
  }
  const untrusted = failure.failure.code === 'pipelineCapabilityUntrusted'
  const review = () =>
    run(async () => {
      const { capabilities } = await callPipelines(hostId, 'pipelines.capabilities', {})
      const { capabilityId } = detail.pipeline.config.collect
      setTrusting(capabilities.find((entry) => entry.manifest?.id === capabilityId) ?? null)
    })
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <p className="text-sm font-medium text-destructive">{botFailureText(failure.failure, t)}</p>
      {failure.detail ? (
        <pre className="scrollbar-sleek max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap text-muted-foreground select-text">
          {failure.detail}
        </pre>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <div className="flex items-center gap-2">
        {untrusted ? (
          <Button size="toolbar" onClick={() => void review()}>
            {t('pipelines.trust.review', 'Check the script')}
          </Button>
        ) : (
          <Button size="toolbar" disabled={busy} onClick={onRetry}>
            {t('pipelines.round.retry', 'Try again')}
          </Button>
        )}
        <Button variant="ghost" size="toolbar" disabled={busy} onClick={onGiveUp}>
          {t('pipelines.round.giveUp', 'Give up this round')}
        </Button>
      </div>
      {trusting ? (
        <PipelineTrustDialog
          hostId={hostId}
          capability={trusting}
          onClose={() => setTrusting(null)}
          onTrusted={() => {
            setTrusting(null)
            onRetry()
          }}
        />
      ) : null}
    </div>
  )
}

function ConfirmBriefs({
  hostId,
  detail
}: {
  hostId: ExecutionHostId
  detail: PipelineCycleDetail
}): React.JSX.Element {
  const t = useTranslate()
  const { briefs, cycle } = detail
  const starts = detail.pipeline.config.delivery !== null
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set())
  const [comment, setComment] = useState<string | null>(null)
  const { busy, error, run } = usePipelineAction()
  const chosen = briefs.filter((brief) => !dropped.has(brief.uid))
  const choose = (uid: string, on: boolean): void => {
    const next = new Set(dropped)
    if (on) {
      next.delete(uid)
    } else {
      next.add(uid)
    }
    setDropped(next)
  }
  const confirm = () =>
    run(() =>
      callPipelines(hostId, 'pipelines.confirm', {
        cycleId: cycle.id,
        briefs: chosen.map(({ uid, version }) => ({ uid, version }))
      })
    )
  const sendBack = () =>
    run(() =>
      callPipelines(hostId, 'pipelines.sendBack', {
        cycleId: cycle.id,
        comment: comment?.trim() ?? ''
      })
    )
  return (
    <>
      <ul className="space-y-2">
        {briefs.map((brief, index) => (
          <PipelineBriefCard
            key={`${brief.uid}:${brief.version}`}
            brief={brief}
            others={briefs}
            chosen={!dropped.has(brief.uid)}
            onChosen={(on) => choose(brief.uid, on)}
            defaultOpen={index === 0}
          />
        ))}
      </ul>
      {comment !== null ? (
        <div className="space-y-2">
          <Textarea
            autoFocus
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            aria-label={t('pipelines.round.comment', 'What should change')}
            placeholder={t('pipelines.round.comment', 'What should change')}
          />
          <div className="flex items-center gap-2">
            <Button
              size="toolbar"
              disabled={busy || comment.trim() === ''}
              onClick={() => void sendBack()}
            >
              {t('pipelines.round.sendBackNow', 'Discuss again')}
            </Button>
            <Button variant="ghost" size="toolbar" onClick={() => setComment(null)}>
              {t('pipelines.action.cancel', 'Cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="toolbar"
              disabled={busy || chosen.length === 0}
              onClick={() => void confirm()}
            >
              {starts
                ? t('pipelines.round.confirmAndStart', 'Confirm {{total}} and start', {
                    total: chosen.length
                  })
                : t('pipelines.round.confirm', 'Confirm {{total}}', { total: chosen.length })}
            </Button>
            <Button variant="outline" size="toolbar" disabled={busy} onClick={() => setComment('')}>
              {t('pipelines.round.sendBack', 'Send back with comments')}
            </Button>
            <Button
              variant="ghost"
              size="toolbar"
              disabled={busy}
              onClick={() =>
                void run(() => callPipelines(hostId, 'pipelines.skip', { cycleId: cycle.id }))
              }
            >
              {t('pipelines.round.skip', 'None this round')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {starts
              ? t(
                  'pipelines.round.startHint',
                  'Ones you leave out come back in the next discussion. Confirmed ones are carried out one at a time, by priority.'
                )
              : t(
                  'pipelines.round.confirmHint',
                  'Ones you leave out come back in the next discussion. Loom does not start the work: turn on carrying out in the settings, or copy a requirement into a chat.'
                )}
          </p>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </>
  )
}

export function PipelineRound({
  hostId,
  cycleId
}: {
  hostId: ExecutionHostId
  cycleId: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const load = useCallback(
    () => callPipelines(hostId, 'pipelines.readRound', { cycleId }),
    [hostId, cycleId]
  )
  const { value: detail, error } = usePipelineRead(load, hostId)
  const [showMaterials, setShowMaterials] = useState(false)
  const action = usePipelineAction()
  if (!detail) {
    return error ? (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    ) : null
  }
  const { cycle, briefs, materials } = detail
  // The page lists the ones left for the next discussion below the round.
  const settled = briefs.filter((brief) => brief.status !== 'candidate')
  const retry = () => void action.run(() => callPipelines(hostId, 'pipelines.retry', { cycleId }))
  const giveUp = () => void action.run(() => callPipelines(hostId, 'pipelines.cancel', { cycleId }))
  const problem = action.error ?? error
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PipelineStageTrack cycle={cycle} />
        <div className="ml-auto flex items-center gap-2">
          {materials.length > 0 ? (
            <Button
              variant="ghost-muted"
              size="toolbar"
              aria-expanded={showMaterials}
              onClick={() => setShowMaterials(!showMaterials)}
            >
              {showMaterials
                ? t('pipelines.round.hideMaterials', 'Hide items')
                : t('pipelines.round.showMaterials', 'Show items ({{total}})', {
                    total: materials.length
                  })}
            </Button>
          ) : null}
          <OpenDiscussionButton hostId={hostId} cycle={cycle} />
        </div>
      </div>
      {showMaterials ? <Materials materials={materials} /> : null}
      {cycle.status === 'collecting' ? (
        <p className="text-sm text-muted-foreground">
          {t('pipelines.round.collecting', 'The collect script is running.')}
        </p>
      ) : null}
      {cycle.status === 'discussing' ? (
        <p className="text-sm text-muted-foreground">
          {t(
            'pipelines.round.discussing',
            'The group is discussing. Its members can read but not change anything.'
          )}
        </p>
      ) : null}
      {cycle.status === 'collecting' || cycle.status === 'discussing' ? (
        <Button variant="outline" size="toolbar" disabled={action.busy} onClick={giveUp}>
          {t('pipelines.round.giveUp', 'Give up this round')}
        </Button>
      ) : null}
      {cycle.status === 'failed' ? (
        <FailedRound
          hostId={hostId}
          detail={detail}
          busy={action.busy}
          onRetry={retry}
          onGiveUp={giveUp}
        />
      ) : null}
      {cycle.status === 'confirming' ? (
        <ConfirmBriefs
          key={briefs.map((brief) => `${brief.uid}:${brief.version}`).join()}
          hostId={hostId}
          detail={detail}
        />
      ) : null}
      {cycle.status === 'done' ? (
        <>
          {cycle.outcome === 'too_few_items' ? (
            <p className="text-sm text-muted-foreground">
              {t(
                'pipelines.round.tooFew',
                '{{waiting}} new items so far; a discussion starts at {{needed}}.',
                { waiting: cycle.waitingCount, needed: detail.pipeline.config.minNewItems }
              )}
            </p>
          ) : null}
          {cycle.outcome === 'no_briefs' && cycle.note ? (
            <p className="text-sm whitespace-pre-wrap">{cycle.note}</p>
          ) : null}
          {settled.length > 0 ? (
            <ul className="space-y-2">
              {settled.map((brief) => (
                <PipelineBriefCard
                  key={brief.uid}
                  brief={brief}
                  others={briefs}
                  defaultOpen={false}
                />
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
    </section>
  )
}
