import React from 'react'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import type { Translate } from '@/i18n/use-translate'
import { getIntlLocale } from '@/i18n/i18n'
import { formatElapsed, timeOf } from './run-view-model'
import type { RunTimelineEntry } from './run-timeline-model'
import { RunAvatar, RunPanel } from './run-view-parts'

type ClarifyEntry = Extract<RunTimelineEntry, { kind: 'clarify' }>

function clockTime(value: string | null): string {
  const ms = timeOf(value)
  return ms
    ? new Date(ms).toLocaleTimeString(getIntlLocale(), { hour: '2-digit', minute: '2-digit' })
    : ''
}

function clarifyTag(entry: ClarifyEntry, t: Translate): string {
  if (entry.status === 'answered') {
    return t('orchestration.run.clarify.resolved', 'Clarified')
  }
  if (entry.status === 'closed') {
    return t('orchestration.run.clarify.closed', 'Closed unanswered')
  }
  return entry.answerer.role === 'you'
    ? t('orchestration.run.clarify.forYou', 'Waiting for your answer')
    : t('orchestration.run.clarify.open', 'Waiting for an answer')
}

function ClarifyCard({
  entry,
  onAnswerInChat,
  t
}: {
  entry: ClarifyEntry
  onAnswerInChat: () => void
  t: Translate
}): React.JSX.Element {
  const pending = entry.status === 'pending'
  return (
    <div
      className={cn(
        'mt-1.5 overflow-hidden rounded-md border text-xs leading-relaxed',
        pending && entry.answerer.role === 'you'
          ? 'border-status-warning-border bg-status-warning-background/40'
          : 'border-border bg-muted/40'
      )}
    >
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-1.5">
        <span
          className={cn(
            'rounded-full px-1.5 text-2xs font-semibold',
            pending
              ? 'bg-status-warning-background text-status-warning-text'
              : 'bg-status-success-background text-status-success'
          )}
        >
          {clarifyTag(entry, t)}
        </span>
        <span className="text-muted-foreground">
          {entry.asker.name} → {entry.answerer.name}
        </span>
        <span className="flex-1" />
        {entry.task ? <span className="truncate text-muted-foreground">{entry.task}</span> : null}
      </div>
      <p className="px-3 py-2 text-sm font-medium whitespace-pre-wrap">{entry.question}</p>
      {entry.answer ? (
        <div className="flex gap-2 border-t border-border/60 px-3 py-2">
          <RunAvatar actor={entry.answerer} className="size-4" />
          <div className="min-w-0">
            <span className="font-semibold">{entry.answerer.name}</span>
            <span className="text-muted-foreground"> · {clockTime(entry.answeredAt)}</span>
            <p className="whitespace-pre-wrap">{entry.answer}</p>
          </div>
        </div>
      ) : null}
      {pending && entry.answerer.role === 'you' ? (
        <div className="flex flex-wrap items-center gap-1.5 px-3 pb-3">
          {entry.options.map((option) => (
            <span
              key={option}
              className="rounded-md border border-border bg-background px-2 py-0.5"
            >
              {option}
            </span>
          ))}
          <span className="flex-1" />
          <Button size="sm" onClick={onAnswerInChat}>
            {t('orchestration.run.clarify.answerInChat', 'Answer in the coordinator chat')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

export function RunTimelinePanel({
  entries,
  highlightKey,
  now,
  onAnswerInChat,
  t
}: {
  entries: RunTimelineEntry[]
  highlightKey: string | null
  now: number
  onAnswerInChat: () => void
  t: Translate
}): React.JSX.Element {
  return (
    <RunPanel title={t('orchestration.run.timeline', 'Activity')} className="flex-1">
      <ol className="flex flex-col gap-4 p-4">
        {entries.length === 0 ? (
          <li className="text-sm text-muted-foreground">
            {t('orchestration.run.timelineEmpty', 'Nothing has happened yet.')}
          </li>
        ) : null}
        {entries.map((entry) => {
          const actor = entry.kind === 'clarify' ? entry.asker : entry.actor
          return (
            <li
              key={entry.key}
              data-run-entry={entry.key}
              className={cn(
                'flex gap-3 rounded-md transition-colors',
                highlightKey === entry.key && 'bg-accent/60'
              )}
            >
              <RunAvatar actor={actor} className="size-6 text-2xs" />
              <div className="min-w-0 flex-1">
                <div className="text-xs">
                  <span className="font-semibold">{actor.name}</span>{' '}
                  <span
                    className={cn(
                      'text-muted-foreground',
                      entry.kind === 'event' && entry.tone === 'danger' && 'text-destructive',
                      entry.kind === 'event' && entry.tone === 'success' && 'text-status-success'
                    )}
                  >
                    {entry.kind === 'clarify'
                      ? t('orchestration.run.clarify.asked', 'asked for clarification')
                      : entry.kind === 'live'
                        ? t('orchestration.run.live', 'is working')
                        : entry.text}
                  </span>
                  <span className="text-muted-foreground"> · {clockTime(entry.at)}</span>
                </div>
                {entry.kind === 'event' && entry.lines.length > 0 ? (
                  <div
                    className={cn(
                      'mt-1.5 rounded-md border px-3 py-2 text-xs leading-relaxed',
                      entry.tone === 'danger'
                        ? 'border-destructive/30 bg-destructive/5'
                        : 'border-border bg-muted/40'
                    )}
                  >
                    {entry.lines.map((line, index) => (
                      <p key={`${index}:${line}`} className="truncate">
                        {line}
                      </p>
                    ))}
                  </div>
                ) : null}
                {entry.kind === 'clarify' ? (
                  <ClarifyCard entry={entry} onAnswerInChat={onAnswerInChat} t={t} />
                ) : null}
                {entry.kind === 'live' ? (
                  <div className="mt-1.5 flex items-center gap-2 text-xs">
                    <LoadingSpinner className="size-3" />
                    <span className="min-w-0 truncate">{entry.text}</span>
                    {entry.since ? (
                      <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                        {formatElapsed(entry.since, now)}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </li>
          )
        })}
      </ol>
    </RunPanel>
  )
}
