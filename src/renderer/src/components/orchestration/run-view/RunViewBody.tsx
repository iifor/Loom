import React, { useMemo, useRef, useState } from 'react'
import { Check, FileDiff, MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { readSentGates, rememberSentGate } from '@/lib/orchestration/collaboration-session-flow'
import { useTranslate } from '@/i18n/use-translate'
import type { RunActivitySnapshot } from './run-activity-types'
import type { CollaborationFlow } from '../../../../../shared/orchestration/collaboration-flow'
import { formatElapsed, runAgentRows, runStatus, runTaskRows, timeOf } from './run-view-model'
import { runSteps } from './run-steps-model'
import { runAttention } from './run-attention-model'
import { RunAttentionCard } from './RunAttentionCard'
import { runTimeline } from './run-timeline-model'
import { locateRunSection, RunStepper } from './RunStepper'
import { RunAgentStrip, RunTaskPanel } from './RunSidePanels'
import { RunCoordinatorMessage } from './RunCoordinatorMessage'
import { RunTimelinePanel } from './RunTimelinePanel'
import { RunStatusBadge } from './run-view-parts'

const HIGHLIGHT_MS = 1600

export function RunViewBody({
  runtimeEnvironmentId,
  snapshot,
  now,
  flow,
  accepted = false,
  onAccept,
  onAnswerInChat,
  onViewChanges,
  onFocusAgent,
  onSendToCoordinator
}: {
  runtimeEnvironmentId?: string | null
  snapshot: RunActivitySnapshot
  now: number
  /** The flow the Run follows, when known; its stages become the steps. */
  flow: CollaborationFlow | null
  accepted?: boolean
  onAccept?: () => void
  onAnswerInChat: () => void
  onViewChanges?: () => void
  onFocusAgent?: (handle: string) => void
  onSendToCoordinator?: (text: string) => 'sent' | 'draft'
}): React.JSX.Element {
  const t = useTranslate()
  const scrollRef = useRef<HTMLDivElement>(null)
  const [highlightKey, setHighlightKey] = useState<string | null>(null)
  const scope = JSON.stringify([runtimeEnvironmentId, snapshot.run.id])
  const [deliveries, setDeliveries] = useState<Partial<Record<string, 'sent' | 'draft'>>>(() =>
    readSentGates(scope)
  )
  const status = runStatus(snapshot, accepted)
  const acceptedRef = useRef<HTMLDivElement>(null)
  const objectiveRef = useRef<HTMLHeadingElement>(null)
  const tasksRef = useRef<HTMLDivElement>(null)
  const [planVisit, setPlanVisit] = useState(0)
  const cardRef = useRef<HTMLDivElement>(null)
  const [selectedKey, setSelectedKey] = useState<string>()
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  const view = useMemo(() => {
    const gates = snapshot.gates.filter(
      (gate) => gate.status !== 'pending' || deliveries[`gate:${gate.id}`] !== 'sent'
    )
    return gates.length === snapshot.gates.length ? snapshot : { ...snapshot, gates }
  }, [snapshot, deliveries])
  const sentCount = snapshot.gates.length - view.gates.length
  const waiting = sentCount > 0 && !view.gates.some((gate) => gate.status === 'pending')
  const steps = useMemo(() => runSteps(view, flow, t, status), [view, flow, t, status])
  const attention = waiting ? null : runAttention(view, accepted, selectedKey)
  const tasks = useMemo(() => runTaskRows(view, t), [view, t])
  const stepTargets = useMemo(() => {
    const byId = new Map(tasks.map((task) => [task.id, task]))
    const targets = new Map<string, string>()
    for (const step of steps) {
      const matches = step.taskIds?.map((id) => byId.get(id)).filter((task) => task !== undefined)
      if (!matches?.length) {
        continue
      }
      const target =
        matches.find(
          (task) =>
            task.clarify === 'needsYou' || task.state === 'failed' || task.state === 'blocked'
        ) ??
        matches.find((task) => task.state === 'running') ??
        matches.find((task) => task.state === 'waiting') ??
        matches[0]
      targets.set(step.key, target.id)
    }
    return targets
  }, [steps, tasks])
  const agents = useMemo(() => runAgentRows(snapshot, t, status), [snapshot, t, status])
  const timeline = useMemo(() => runTimeline(snapshot, t), [snapshot, t])
  const done = snapshot.tasks.filter((task) => task.status === 'completed').length

  const stopped = status === 'blocked' || status === 'verify'
  const end = stopped
    ? Math.max(
        ...snapshot.tasks.map((task) => timeOf(task.completed_at)),
        ...snapshot.dispatches.map((dispatch) => timeOf(dispatch.completed_at))
      ) || timeOf(snapshot.run.updated_at)
    : now
  const meta = {
    elapsed: formatElapsed(snapshot.run.created_at, end),
    done,
    total: snapshot.tasks.length
  }

  const metaText =
    status === 'done' || !end
      ? t('orchestration.run.metaDone', '{{done}}/{{total}} tasks done', meta)
      : stopped
        ? t(
            'orchestration.run.metaElapsed',
            'Elapsed {{elapsed}} · {{done}}/{{total}} tasks done',
            meta
          )
        : t(
            'orchestration.run.meta',
            'Running for {{elapsed}} · {{done}}/{{total}} tasks done',
            meta
          )

  const reveal = (key: string | undefined): void => {
    if (!key) {
      return
    }
    scrollRef.current
      ?.querySelector(`[data-run-entry="${CSS.escape(key)}"]`)
      ?.scrollIntoView({ block: 'center', behavior: motionSafeScrollBehavior() })
    setHighlightKey(key)
    window.setTimeout(() => setHighlightKey((k) => (k === key ? null : k)), HIGHLIGHT_MS)
  }
  const revealTask = (taskId: string): void => {
    const pending = view.gates.find((gate) => gate.task_id === taskId && gate.status === 'pending')
    if (pending) {
      goToAnswer(`gate:${pending.id}`)
      return
    }
    const forTask = timeline.filter(
      (entry) =>
        entry.taskId === taskId ||
        (entry.kind === 'event' && entry.dispatches?.some((dispatch) => dispatch.taskId === taskId))
    )
    const question = forTask.find(
      (entry) => !deliveries[entry.key] && entry.kind === 'clarify' && entry.status === 'pending'
    )
    reveal((question ?? forTask.at(-1))?.key)
  }
  const openTask = (taskId: string): void => {
    setOpenTaskId(taskId)
    window.requestAnimationFrame(() => {
      const row = tasksRef.current?.querySelector(`[data-run-task="${CSS.escape(taskId)}"]`)
      row?.querySelector('button')?.focus({ preventScroll: true })
      row?.scrollIntoView({ block: 'nearest', behavior: motionSafeScrollBehavior() })
    })
  }
  const goToAnswer = (key: string): void => {
    setSelectedKey(key)
    window.requestAnimationFrame(() => {
      const card = cardRef.current
      card?.scrollIntoView({ block: 'center', behavior: motionSafeScrollBehavior() })
      const target = card?.querySelector('textarea') ?? card?.querySelector('button')
      target?.focus({ preventScroll: true })
    })
  }
  const deliver = (key: string, text: string, feedback: boolean): 'sent' | 'draft' | null => {
    if (!onSendToCoordinator || deliveries[key]) {
      return null
    }
    const result = onSendToCoordinator(text)
    if (feedback && result === 'sent') {
      return result
    }
    setDeliveries((prev) => ({ ...prev, [key]: result }))
    if (result === 'sent' && key.startsWith('gate:')) {
      rememberSentGate(scope, key)
    }
    if (result === 'draft') {
      onAnswerInChat()
    }
    return result
  }

  const showPlan = (): void => {
    setOpenTaskId(null)
    setPlanVisit((n) => n + 1)
    window.requestAnimationFrame(() =>
      locateRunSection(attention?.kind === 'plan' ? cardRef.current : tasksRef.current)
    )
  }
  const chatButton = (
    <Button type="button" size="toolbar" variant="link-muted" onClick={onAnswerInChat}>
      <MessageSquare className="size-3.5" aria-hidden="true" />
      {t('orchestration.run.needsYou.openChat', 'Open coordinator chat')}
    </Button>
  )
  const filterTask = openTaskId ? tasks.find((row) => row.id === openTaskId) : undefined
  const shownTimeline = filterTask
    ? timeline.filter(
        (entry) =>
          entry.taskId === filterTask.id ||
          (entry.kind === 'event' &&
            entry.dispatches?.some((dispatch) => dispatch.taskId === filterTask.id))
      )
    : timeline

  return (
    <div className="@container h-full bg-background">
      <div
        ref={scrollRef}
        className="scrollbar-sleek flex h-full flex-col overflow-y-auto @5xl:overflow-hidden"
      >
        <header className="flex shrink-0 flex-col gap-3 border-b border-border px-5 pt-4 pb-3.5">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-start justify-between gap-2">
              <h1
                ref={objectiveRef}
                tabIndex={-1}
                title={snapshot.run.objective}
                className="line-clamp-2 rounded-md outline-none focus:bg-accent text-base font-semibold leading-snug"
              >
                {snapshot.run.objective}
              </h1>
              {status !== 'done' ? chatButton : null}
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              {status !== 'done' && !attention && !waiting ? (
                <RunStatusBadge status={status} t={t} />
              ) : null}
              <p className="text-xs text-muted-foreground">{metaText}</p>
            </div>
          </div>
          {agents.length > 0 ? (
            <RunAgentStrip rows={agents} now={now} onFocusAgent={onFocusAgent} t={t} />
          ) : null}
          <RunStepper
            steps={steps}
            actionFor={(step) => {
              if (step.key === 'intake') {
                return () => locateRunSection(objectiveRef.current)
              }
              if (step.key === 'plan') {
                return showPlan
              }
              if (step.key === 'accept') {
                return status === 'done' || attention?.kind === 'verify'
                  ? () => locateRunSection(acceptedRef.current ?? cardRef.current)
                  : undefined
              }
              const target = stepTargets.get(step.key)
              return target ? () => openTask(target) : undefined
            }}
          />
        </header>
        {status === 'done' ? (
          <div
            ref={acceptedRef}
            tabIndex={-1}
            className="mx-4 mt-4 flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 outline-none focus:ring-2 focus:ring-ring"
          >
            <span
              role="status"
              className="mr-auto inline-flex items-center gap-1.5 text-sm font-medium text-status-success"
            >
              <Check className="size-4" aria-hidden="true" />
              {t('orchestration.run.step.accepted', 'Accepted')}
            </span>
            {onViewChanges ? (
              <Button type="button" size="xs" variant="outline" onClick={onViewChanges}>
                <FileDiff aria-hidden="true" />
                {t('orchestration.run.workspaceChanges', 'View workspace changes')}
              </Button>
            ) : null}
            {chatButton}
          </div>
        ) : null}
        {attention || sentCount > 0 ? (
          <div
            ref={cardRef}
            tabIndex={-1}
            className="scrollbar-sleek outline-none focus:bg-accent flex shrink-0 flex-col gap-2 px-4 pt-4 @5xl:max-h-[45%] @5xl:overflow-y-auto"
          >
            {sentCount > 0 ? (
              <p role="status" className="text-xs text-muted-foreground">
                {t(
                  'orchestration.run.needsYou.sentCount',
                  'Sent {{count}} · Waiting for the coordinator',
                  { count: sentCount }
                )}
              </p>
            ) : null}
            {attention ? (
              <RunAttentionCard
                attention={attention}
                delivered={deliveries[attention.key] ?? null}
                onSend={
                  onSendToCoordinator
                    ? (text, feedback) => deliver(attention.key, text, feedback)
                    : undefined
                }
                onAccept={onAccept}
                onFocusAgent={onFocusAgent}
                onSelectTask={openTask}
                onQuestion={setSelectedKey}
                t={t}
              />
            ) : null}
          </div>
        ) : null}
        <div
          ref={tasksRef}
          tabIndex={-1}
          className="flex flex-col gap-4 p-4 outline-none focus:[&>section]:ring-2 focus:[&>section]:ring-ring @5xl:min-h-0 @5xl:flex-1 @5xl:flex-row @5xl:items-start"
        >
          <RunTaskPanel
            key={planVisit}
            rows={tasks}
            fullWidth={timeline.length === 0 && !(status === 'running' && onSendToCoordinator)}
            attention={attention}
            loadingMore={status === 'planning'}
            planning={status === 'planning' || status === 'review'}
            openTaskId={openTaskId}
            onOpenTaskChange={setOpenTaskId}
            onSelectTask={revealTask}
            onFocusAgent={onFocusAgent}
            t={t}
          />
          {timeline.length > 0 || (status === 'running' && onSendToCoordinator) ? (
            <div className="flex w-full min-w-0 flex-col gap-2 @5xl:max-h-full @5xl:flex-1">
              {timeline.length > 0 ? (
                <RunTimelinePanel
                  key={filterTask?.id}
                  pageRef={scrollRef}
                  entries={shownTimeline}
                  filter={
                    filterTask
                      ? {
                          index: filterTask.index,
                          label: filterTask.label,
                          clear: () => setOpenTaskId(null)
                        }
                      : null
                  }
                  deliveries={deliveries}
                  highlightKey={highlightKey}
                  now={now}
                  onAnswer={goToAnswer}
                  onFocusAgent={onFocusAgent}
                  t={t}
                />
              ) : null}
              {onSendToCoordinator ? (
                <RunCoordinatorMessage
                  active={status === 'running'}
                  onSend={onSendToCoordinator}
                  onOpenChat={onAnswerInChat}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
