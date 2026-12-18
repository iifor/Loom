import React from 'react'
import { AlertCircle, Check, X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import type { Translate } from '@/i18n/use-translate'
import type { RunActor } from './run-timeline-model'
import type { RunStatus } from './run-view-model'

export function RunAvatar({
  actor,
  className
}: {
  actor: RunActor
  className?: string
}): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded-full text-3xs font-semibold',
        actor.role === 'coordinator' && 'bg-foreground text-background',
        actor.role === 'worker' && 'bg-muted text-foreground',
        actor.role === 'you' && 'border border-border text-muted-foreground',
        className
      )}
    >
      {actor.name.slice(0, 1).toUpperCase()}
    </span>
  )
}

const STATUS_TONE: Record<RunStatus, string> = {
  planning: 'border-status-info-border bg-status-info-background text-status-info',
  review: 'border-status-warning-border bg-status-warning-background text-status-warning-text',
  running: 'border-status-info-border bg-status-info-background text-status-info',
  needsYou: 'border-status-warning-border bg-status-warning-background text-status-warning-text',
  blocked: 'border-destructive/30 bg-destructive/10 text-destructive',
  verify: 'border-status-success-border bg-status-success-background text-status-success',
  done: 'border-status-success-border bg-status-success-background text-status-success'
}

function StatusMark({ status }: { status: RunStatus }): React.JSX.Element {
  if (status === 'running' || status === 'planning') {
    return (
      <span className="inline-flex text-status-info">
        <LoadingSpinner className="size-3" />
      </span>
    )
  }
  if (status === 'done' || status === 'verify') {
    return <Check className="size-3" aria-hidden="true" />
  }
  if (status === 'blocked') {
    return <X className="size-3" aria-hidden="true" />
  }
  return <AlertCircle className="size-3" aria-hidden="true" />
}

export function runStatusLabel(status: RunStatus, t: Translate): string {
  switch (status) {
    case 'planning':
      return t('orchestration.run.status.planning', 'Splitting tasks')
    case 'review':
      return t('orchestration.run.status.review', 'Plan ready')
    case 'running':
      return t('orchestration.run.status.running', 'Running')
    case 'needsYou':
      return t('orchestration.run.status.needsYou', 'Needs your answer')
    case 'blocked':
      return t('orchestration.run.status.blocked', 'Stopped')
    case 'verify':
      return t('orchestration.run.status.verify', 'Ready to verify')
    case 'done':
      return t('orchestration.run.status.done', 'Done')
  }
}

export function RunStatusBadge({
  status,
  t
}: {
  status: RunStatus
  t: Translate
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium',
        STATUS_TONE[status]
      )}
    >
      <StatusMark status={status} />
      {runStatusLabel(status, t)}
    </span>
  )
}

export function RunPanel({
  title,
  aside,
  toolbar,
  children,
  className,
  bodyRef,
  bodyClassName,
  onBodyScroll
}: {
  title: React.ReactNode
  aside?: React.ReactNode
  toolbar?: React.ReactNode
  children: React.ReactNode
  className?: string
  bodyRef?: React.Ref<HTMLDivElement>
  bodyClassName?: string
  onBodyScroll?: React.UIEventHandler<HTMLDivElement>
}): React.JSX.Element {
  return (
    <section
      className={cn('flex min-w-0 flex-col rounded-lg border border-border bg-card', className)}
    >
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <h2 className="min-w-0 truncate text-sm font-semibold">{title}</h2>
        {aside ? <span className="flex min-w-0 shrink-0 items-center text-xs">{aside}</span> : null}
      </header>
      {toolbar}
      <div ref={bodyRef} onScroll={onBodyScroll} className={cn('min-h-0', bodyClassName)}>
        {children}
      </div>
    </section>
  )
}
