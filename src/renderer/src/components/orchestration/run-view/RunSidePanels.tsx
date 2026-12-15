import React from 'react'
import { Check, X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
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

function TaskStateMark({ row }: { row: RunTaskRow }): React.JSX.Element | null {
  if (row.state === 'running') {
    return <LoadingSpinner className="size-3" />
  }
  if (row.state === 'done') {
    return <Check className="size-3" aria-hidden="true" />
  }
  if (row.state === 'failed') {
    return <X className="size-3" aria-hidden="true" />
  }
  return null
}

export function RunTaskPanel({
  rows,
  loadingMore,
  onSelectTask,
  t
}: {
  rows: RunTaskRow[]
  loadingMore: boolean
  onSelectTask: (taskId: string) => void
  t: Translate
}): React.JSX.Element {
  return (
    <RunPanel title={t('orchestration.run.tasks', 'Tasks')} className="w-80 shrink-0">
      <ol className="flex flex-col gap-0.5 p-2">
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              onClick={() => onSelectTask(row.id)}
              className={cn(
                'flex w-full gap-2.5 rounded-md p-2 text-left hover:bg-accent',
                row.state === 'running' && 'bg-accent/60',
                row.state === 'failed' && 'bg-destructive/5'
              )}
            >
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-3xs font-semibold">
                T{row.index}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{row.label}</span>
                  <span
                    className={cn(
                      'flex shrink-0 items-center gap-1 text-xs',
                      row.state === 'done' && 'text-status-success',
                      row.state === 'failed' && 'text-destructive',
                      (row.state === 'waiting' || row.state === 'blocked') &&
                        'text-muted-foreground'
                    )}
                  >
                    <TaskStateMark row={row} />
                    {taskStateLabel(row, t)}
                  </span>
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {[
                    row.agent,
                    row.detail,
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
                    .join(' · ')}
                </span>
                {row.clarify !== 'none' ? (
                  <span
                    className={cn(
                      'mt-0.5 w-fit rounded-full px-1.5 text-2xs',
                      row.clarify === 'needsYou'
                        ? 'bg-status-warning-background text-status-warning-text'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {row.clarify === 'needsYou'
                      ? t('orchestration.run.task.needsYou', 'Question for you')
                      : t('orchestration.run.task.asking', 'Asking the coordinator')}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {loadingMore ? (
        <div className="flex items-center gap-2 px-4 pb-3 text-xs text-muted-foreground">
          <LoadingSpinner className="size-3" />
          {t('orchestration.run.tasksLoading', 'Splitting the request into tasks…')}
        </div>
      ) : null}
    </RunPanel>
  )
}

export function RunAgentPanel({
  rows,
  now,
  t
}: {
  rows: RunAgentRow[]
  now: number
  t: Translate
}): React.JSX.Element {
  return (
    <div className="flex w-72 shrink-0 flex-col gap-3">
      {rows.map((row) => (
        <section
          key={row.key}
          className="flex flex-col gap-1.5 rounded-lg border border-border bg-card px-3.5 py-3"
        >
          <div className="flex items-center gap-2">
            <RunAvatar actor={{ name: row.name, role: row.role }} />
            <span className="truncate text-sm font-semibold">{row.name}</span>
            <span className="text-xs text-muted-foreground">
              {row.role === 'coordinator'
                ? t('orchestration.run.role.coordinator', 'Coordinates')
                : t('orchestration.run.role.worker', 'Works')}
            </span>
          </div>
          <div
            className={cn(
              'flex items-center gap-2 text-xs',
              row.busy ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            {row.busy ? <LoadingSpinner className="size-3" /> : null}
            <span className="min-w-0 flex-1 truncate">{row.detail}</span>
            {row.busy && row.since ? (
              <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                {formatElapsed(row.since, now)}
              </span>
            ) : null}
          </div>
        </section>
      ))}
    </div>
  )
}
