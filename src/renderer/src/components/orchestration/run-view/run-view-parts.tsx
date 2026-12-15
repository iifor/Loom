import React from 'react'
import { cn } from '@/lib/class-names'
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
  planning: 'bg-muted text-foreground',
  review: 'bg-status-warning-background text-status-warning-text',
  running: 'bg-muted text-foreground',
  needsYou: 'bg-status-warning-background text-status-warning-text',
  blocked: 'bg-destructive/10 text-destructive',
  verify: 'bg-status-success-background text-status-success'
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
        'inline-flex h-5 items-center rounded-full px-2 text-xs font-medium',
        STATUS_TONE[status]
      )}
    >
      {runStatusLabel(status, t)}
    </span>
  )
}

export function RunPanel({
  title,
  aside,
  children,
  className
}: {
  title: string
  aside?: React.ReactNode
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <section className={cn('min-w-0 rounded-lg border border-border bg-card', className)}>
      <header className="flex h-10 items-center justify-between gap-2 border-b border-border px-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {aside ? <span className="truncate text-xs text-muted-foreground">{aside}</span> : null}
      </header>
      {children}
    </section>
  )
}
