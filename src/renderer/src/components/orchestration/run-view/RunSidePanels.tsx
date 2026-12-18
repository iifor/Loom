import { RunReport } from './RunReport'
import React, { useLayoutEffect, useRef, useState } from 'react'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible'
import { ArrowUpRight, Check, ChevronDown, CircleHelp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import type { RunAttention } from './run-attention-model'
import type { Translate } from '@/i18n/use-translate'
import { formatElapsed, type RunAgentRow, type RunTaskRow } from './run-view-model'
import { RunAvatar, RunPanel } from './run-view-parts'

function taskStateLabel(row: RunTaskRow, t: Translate): string {
  switch (row.state) {
    case 'done':
      return t('orchestration.run.task.done', 'Done')
    case 'running':
      return t('orchestration.run.task.running', 'Running')
    case 'failed':
      return t('orchestration.run.task.failed', 'Did not pass')
    case 'blocked':
      return t('orchestration.run.task.blocked', 'Blocked')
    case 'waiting':
      return t('orchestration.run.task.waiting', 'Waiting')
  }
}

const TASK_INDEX_TONE: Record<RunTaskRow['state'], string> = {
  done: 'border-status-success-border bg-status-success-background text-status-success',
  running: 'border-status-info-border bg-status-info-background text-status-info',
  failed: 'border-destructive/30 bg-destructive/10 text-destructive',
  blocked: 'border-destructive/30 bg-destructive/10 text-destructive',
  waiting: 'border-border bg-muted text-muted-foreground'
}

const TASK_PILL_TONE: Record<RunTaskRow['state'], string> = {
  done: 'border-status-success-border bg-status-success-background text-status-success',
  running: 'border-status-info-border bg-status-info-background text-status-info',
  failed: 'border-destructive/30 bg-destructive/10 text-destructive',
  blocked: 'border-destructive/30 bg-destructive/10 text-destructive',
  waiting: 'border-border bg-muted/60 text-muted-foreground'
}

function TaskStateMark({ row }: { row: RunTaskRow }): React.JSX.Element | null {
  if (row.state === 'running') {
    return (
      <span className="inline-flex text-status-info">
        <LoadingSpinner className="size-3" />
      </span>
    )
  }
  if (row.state === 'done') {
    return <Check className="size-3" aria-hidden="true" />
  }
  if (row.state === 'failed' || row.state === 'blocked') {
    return <X className="size-3" aria-hidden="true" />
  }
  return null
}

type TaskFilter = 'all' | 'running' | 'issues'

function useFollowTask(taskId: string | undefined, filter: TaskFilter) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const followedTop = useRef(0)
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (body) {
      body.scrollTop = 0
      followedTop.current = 0
    }
  }, [filter])
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (
      !taskId ||
      !body ||
      body.clientHeight === body.scrollHeight ||
      Math.abs(body.scrollTop - followedTop.current) > 1
    ) {
      return
    }
    const task = body.querySelector(`[data-run-task="${CSS.escape(taskId)}"]`)
    if (!task) {
      return
    }
    const bounds = body.getBoundingClientRect()
    const row = task.getBoundingClientRect()
    if (row.top < bounds.top || row.bottom > bounds.bottom) {
      body.scrollTop += row.top - bounds.top - 8
      followedTop.current = body.scrollTop
    }
  }, [taskId, filter])
  return bodyRef
}

export function RunTaskPanel({
  rows,
  attention,
  fullWidth,
  loadingMore,
  planning = false,
  openTaskId = null,
  onOpenTaskChange,
  onSelectTask,
  onFocusAgent,
  t
}: {
  rows: RunTaskRow[]
  attention: RunAttention | null
  fullWidth: boolean
  loadingMore: boolean
  /** Before the plan is confirmed every task waits, so per-task state says nothing. */
  planning?: boolean
  openTaskId?: string | null
  onOpenTaskChange?: (taskId: string | null) => void
  onSelectTask: (taskId: string) => void
  onFocusAgent?: (handle: string) => void
  t: Translate
}): React.JSX.Element {
  const [filter, setFilter] = useState<TaskFilter>('all')
  const groups = {
    all: rows,
    running: rows.filter((row) => row.state === 'running'),
    issues: rows.filter(
      (row) => row.state === 'failed' || row.state === 'blocked' || row.sentBack > 0
    )
  }
  const showFilters = !planning && (rows.length >= 8 || groups.issues.length > 0)
  const visible = groups[filter]
  if (
    filter !== 'all' &&
    (!showFilters ||
      !visible.length ||
      (openTaskId && !visible.some((row) => row.id === openTaskId)))
  ) {
    setFilter('all')
  }
  const current = openTaskId ? undefined : visible.find((row) => row.state === 'running')
  const bodyRef = useFollowTask(current?.id, filter)
  const labels: Record<TaskFilter, string> = {
    all: t('orchestration.run.allTasks', 'All'),
    running: t('orchestration.run.task.running', 'Running'),
    issues: t('orchestration.run.taskIssues', 'Issues')
  }
  return (
    <RunPanel
      bodyRef={bodyRef}
      toolbar={
        showFilters ? (
          <div className="flex shrink-0 flex-wrap gap-1 border-b border-border px-2 py-1.5">
            {(['all', 'running', 'issues'] as const).map((key) => (
              <Button
                key={key}
                type="button"
                size="xs"
                variant={filter === key ? 'secondary-pill' : 'ghost'}
                aria-pressed={filter === key}
                disabled={!groups[key].length}
                onClick={() => {
                  if (filter !== key) {
                    if (openTaskId && !groups[key].some((row) => row.id === openTaskId)) {
                      onOpenTaskChange?.(null)
                    }
                    setFilter(key)
                  }
                }}
              >
                {labels[key]} <span className="tabular-nums">{groups[key].length}</span>
              </Button>
            ))}
          </div>
        ) : null
      }
      title={t('orchestration.run.tasks', 'Tasks')}
      aside={
        <span className="text-muted-foreground tabular-nums">
          {rows.filter((row) => row.state === 'done').length}/{rows.length}
        </span>
      }
      className={cn('w-full @5xl:max-h-full', !fullWidth && '@5xl:w-96 @5xl:shrink-0')}
      bodyClassName="scrollbar-sleek @5xl:overflow-y-auto"
    >
      <ol className="flex flex-col gap-1 p-2">
        {visible.map((row) => {
          const blocked = attention?.kind === 'blocked' && attention.taskId === row.id
          const needsAnswer = row.clarify === 'needsYou' && attention?.kind === 'gate'
          const meta = [
            row.agent,
            blocked ? null : row.detail,
            row.sentBack > 0
              ? t('orchestration.run.task.returned', 'Sent back {{count}} times', {
                  count: row.sentBack
                })
              : row.attempts > 1
                ? t('orchestration.run.task.retried', 'Retried {{count}} times', {
                    count: row.attempts - 1
                  })
                : ''
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <li
              key={row.id}
              data-run-task={row.id}
              data-current={openTaskId === row.id || undefined}
              className={cn(
                'rounded-md border border-transparent transition-colors',
                row.state === 'running' && 'border-status-info-border bg-status-info-background/50',
                (row.state === 'failed' || row.state === 'blocked') &&
                  'border-destructive/25 bg-destructive/[0.05]',
                openTaskId === row.id && 'border-foreground/25 bg-accent'
              )}
            >
              <Collapsible
                {...(onOpenTaskChange
                  ? {
                      open: openTaskId === row.id,
                      onOpenChange: (open: boolean) => onOpenTaskChange(open ? row.id : null)
                    }
                  : {})}
              >
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="group flex w-full cursor-pointer items-start gap-2.5 rounded-md p-2 text-left outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-3xs font-semibold',
                        TASK_INDEX_TONE[row.state]
                      )}
                    >
                      T{row.index}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex items-start justify-between gap-2">
                        <span className="min-w-0 text-sm font-medium line-clamp-2 wrap-anywhere group-data-[state=open]:line-clamp-none">
                          {row.label}
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          {planning && row.state === 'waiting' && !needsAnswer ? null : (
                            <span
                              className={cn(
                                'inline-flex h-5 items-center gap-1 rounded-full border px-2 text-2xs font-medium',
                                needsAnswer
                                  ? 'border-status-warning-border bg-status-warning-background text-status-warning-text'
                                  : TASK_PILL_TONE[row.state]
                              )}
                            >
                              {needsAnswer ? (
                                <CircleHelp className="size-3" aria-hidden="true" />
                              ) : (
                                <TaskStateMark row={row} />
                              )}
                              <span>
                                {needsAnswer
                                  ? t('orchestration.run.task.needsYou', 'Question for you')
                                  : taskStateLabel(row, t)}
                              </span>
                            </span>
                          )}
                          <ChevronDown
                            aria-hidden="true"
                            className="size-3.5 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
                          />
                        </span>
                      </span>
                      {meta ? (
                        <span className="text-xs text-muted-foreground truncate group-data-[state=open]:whitespace-normal group-data-[state=open]:wrap-anywhere">
                          {meta}
                        </span>
                      ) : null}
                      {row.clarify === 'open' ? (
                        <span className="w-fit rounded-full bg-muted px-1.5 text-2xs text-muted-foreground">
                          {t('orchestration.run.task.asking', 'Asking the coordinator')}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="flex flex-col gap-2 px-2 pb-2.5 pl-9.5 text-xs">
                    {row.spec ? (
                      <p className="leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground/90">
                        {row.spec}
                      </p>
                    ) : null}
                    {row.result ? (
                      <div className="rounded-md border border-status-success-border bg-status-success-background/50 px-2.5 py-2">
                        <RunReport
                          text={row.result}
                          title={t('orchestration.run.task.result', 'Result')}
                        />
                      </div>
                    ) : null}
                    {(row.handle && onFocusAgent) || needsAnswer ? (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {row.handle && onFocusAgent ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => onFocusAgent(row.handle!)}
                          >
                            {t('orchestration.run.inspectAgent', 'Inspect')}
                            <ArrowUpRight className="size-3" aria-hidden="true" />
                          </Button>
                        ) : null}
                        {needsAnswer ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => onSelectTask(row.id)}
                          >
                            {t('orchestration.run.clarify.goToAnswer', 'Go to question')}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </li>
          )
        })}
      </ol>
      {loadingMore ? (
        <div className="flex items-center gap-2 px-4 pb-3 text-xs text-muted-foreground">
          <span className="inline-flex text-status-info">
            <LoadingSpinner className="size-3" />
          </span>
          {t('orchestration.run.tasksLoading', 'Splitting the request into tasks…')}
        </div>
      ) : null}
    </RunPanel>
  )
}

/** Compact inline strip of participating agents; click any chip to inspect its live session. */
export function RunAgentStrip({
  rows,
  now,
  onFocusAgent,
  t
}: {
  rows: RunAgentRow[]
  now: number
  onFocusAgent?: (handle: string) => void
  t: Translate
}): React.JSX.Element {
  return (
    <ul className="flex flex-wrap items-center gap-1.5">
      {rows.map((row) => {
        const role =
          row.role === 'coordinator'
            ? t('orchestration.run.role.coordinator', 'Coordinates')
            : t('orchestration.run.role.worker', 'Works')
        const summary = [row.name, role, row.detail].filter(Boolean).join(' · ')
        const interactive = Boolean(row.handle && onFocusAgent)
        const content = (
          <>
            <RunAvatar actor={{ name: row.name, role: row.role }} className="size-4 text-3xs" />
            <span className="truncate font-medium text-foreground">{row.name}</span>
            <span className="inline-flex text-status-info">
              <LoadingSpinner className="size-3 shrink-0" />
            </span>
            {row.since ? (
              <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                {formatElapsed(row.since, now)}
              </span>
            ) : null}
            {interactive ? (
              <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
            ) : null}
          </>
        )
        return (
          <li key={row.key} title={summary} className="max-w-full">
            {interactive ? (
              <button
                type="button"
                onClick={() => onFocusAgent!(row.handle!)}
                className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-status-info-border bg-status-info-background/60 px-2.5 py-0.5 text-xs text-foreground transition-colors outline-none hover:bg-status-info-background focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {content}
              </button>
            ) : (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-foreground">
                {content}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
