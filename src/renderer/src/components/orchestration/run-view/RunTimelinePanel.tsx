import { RunReport } from './RunReport'
import React, { useLayoutEffect, useRef, useState } from 'react'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { ArrowDown, ArrowUpRight, ChevronDown, X } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useIntlLocale, type Translate } from '@/i18n/use-translate'
import { formatElapsed, timeOf } from './run-view-model'
import type { RunTimelineEntry } from './run-timeline-model'
import { RunAvatar, RunPanel } from './run-view-parts'

type ClarifyEntry = Extract<RunTimelineEntry, { kind: 'clarify' }>

function clockTime(value: string | null, locale: string): string {
  const ms = timeOf(value)
  return ms ? new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : ''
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
  delivered,
  locale,
  onAnswer,
  t
}: {
  entry: ClarifyEntry
  delivered: 'sent' | 'draft' | null
  locale: string
  onAnswer: (key: string) => void
  t: Translate
}): React.JSX.Element {
  if (entry.status === 'answered') {
    return (
      <Collapsible>
        <CollapsibleTrigger variant="row">
          <span className="min-w-0 truncate group-data-[state=open]:whitespace-pre-wrap group-data-[state=open]:wrap-anywhere">
            {entry.question || clarifyTag(entry, t)}
          </span>
          <ChevronDown
            className="size-3.5 shrink-0 group-data-[state=open]:rotate-180"
            aria-hidden="true"
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="text-xs leading-relaxed wrap-anywhere">
            <p className="mb-1 text-muted-foreground">
              {[entry.asker.name, clockTime(entry.at, locale), entry.task, clarifyTag(entry, t)]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {entry.answer ? (
              <div className="flex gap-2 border-t border-border/60 px-3 py-2">
                <RunAvatar actor={entry.answerer} className="size-4" />
                <div className="min-w-0">
                  <span className="font-semibold">{entry.answerer.name}</span>
                  <span className="text-muted-foreground">
                    {' '}
                    · {clockTime(entry.answeredAt, locale)}
                  </span>
                  <p className="whitespace-pre-wrap">{entry.answer}</p>
                </div>
              </div>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>
    )
  }
  const pending = entry.status === 'pending' && !delivered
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
            entry.status === 'pending'
              ? 'bg-status-warning-background text-status-warning-text'
              : 'bg-status-success-background text-status-success'
          )}
        >
          {delivered
            ? delivered === 'sent'
              ? t('orchestration.run.needsYou.sent', 'Sent to the coordinator')
              : t(
                  'orchestration.run.needsYou.draft',
                  'Your reply is waiting in the coordinator chat; send it there'
                )
            : clarifyTag(entry, t)}
        </span>
        <span className="text-muted-foreground">
          {entry.asker.name} → {entry.answerer.name}
        </span>
        <span className="flex-1" />
        {entry.task ? <span className="truncate text-muted-foreground">{entry.task}</span> : null}
      </div>
      <p className="px-3 py-2 text-sm font-medium whitespace-pre-wrap">{entry.question}</p>
      {pending && entry.answerer.role === 'you' ? (
        <Button type="button" size="sm" variant="link" onClick={() => onAnswer(entry.key)}>
          {t('orchestration.run.clarify.goToAnswer', 'Go to question')}
        </Button>
      ) : null}
    </div>
  )
}

const COLLAPSE_LINES = 4
const COLLAPSE_CHARS = 220

function EventBody({
  body,
  tone,
  t
}: {
  body: string
  tone: 'default' | 'success' | 'danger'
  t: Translate
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const collapsible = body.split('\n').length > COLLAPSE_LINES || body.length > COLLAPSE_CHARS
  return (
    <div
      className={cn(
        'mt-1.5 rounded-md border px-3 py-2 text-xs leading-relaxed',
        tone === 'danger' ? 'border-destructive/30 bg-destructive/5' : 'border-border bg-muted/40'
      )}
    >
      <RunReport text={body} collapsed={collapsible && !expanded} />
      {collapsible ? (
        <Button
          type="button"
          variant="link-muted"
          size="inlineText"
          aria-expanded={expanded}
          className="mt-1.5"
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded
            ? t('orchestration.run.reportCollapse', 'Show less')
            : t('orchestration.run.reportExpand', 'Show full report')}
          <ChevronDown
            className={cn('size-3 transition-transform', expanded && 'rotate-180')}
            aria-hidden="true"
          />
        </Button>
      ) : null}
    </div>
  )
}

// Within this distance of the end, new activity keeps the log pinned to its newest entry.
const STICK_PX = 96

export function RunTimelinePanel({
  pageRef,
  entries,
  filter = null,
  deliveries,
  highlightKey,
  now,
  onAnswer,
  onFocusAgent,
  t
}: {
  pageRef: React.RefObject<HTMLDivElement | null>
  entries: RunTimelineEntry[]
  /** The task the log is narrowed to, shown as a chip that clears it. */
  filter?: { index: number; label: string; clear: () => void } | null
  deliveries?: Partial<Record<string, 'sent' | 'draft'>>
  highlightKey: string | null
  now: number
  onAnswer: (key: string) => void
  onFocusAgent?: (handle: string) => void
  t: Translate
}): React.JSX.Element {
  const locale = useIntlLocale()
  const bodyRef = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState<string | null>(null)
  const lastKey = entries.at(-1)?.key
  const seenIndex = entries.findIndex((entry) => entry.key === seen)
  const unread = seenIndex === -1 ? 0 : entries.length - seenIndex - 1
  React.useEffect(() => {
    const body = bodyRef.current
    const page = pageRef.current
    if (!body || !page) {
      return
    }
    const update = (): void => {
      const scroller = body.scrollHeight > body.clientHeight ? body : page
      const nearEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < STICK_PX
      setSeen((previous) => (nearEnd ? null : (previous ?? lastKey ?? null)))
    }
    page.addEventListener('scroll', update)
    body.addEventListener('scroll', update)
    return () => {
      page.removeEventListener('scroll', update)
      body.removeEventListener('scroll', update)
    }
  }, [lastKey, pageRef])
  const followLatest = React.useEffectEvent(() => {
    const body = bodyRef.current
    if (body && seen === null) {
      body.scrollTop = body.scrollHeight
    }
  })
  useLayoutEffect(() => {
    followLatest()
  }, [lastKey, entries.length])
  return (
    <RunPanel
      title={t('orchestration.run.timeline', 'Activity')}
      aside={
        filter ? (
          <button
            type="button"
            onClick={filter.clear}
            title={t('orchestration.run.filter.clear', 'Show all activity')}
            className="inline-flex max-w-56 cursor-pointer items-center gap-1 rounded-full border border-border bg-muted/60 py-0.5 pr-1.5 pl-2 text-2xs text-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <span className="truncate">
              {t('orchestration.run.filter.only', 'Only T{{index}} · {{task}}', {
                index: filter.index,
                task: filter.label
              })}
            </span>
            <X className="size-3 shrink-0" aria-hidden="true" />
          </button>
        ) : null
      }
      className="w-full @5xl:min-h-0"
      bodyRef={bodyRef}
      bodyClassName="scrollbar-sleek @5xl:overflow-y-auto"
    >
      <ol className="flex flex-col gap-3 p-4">
        {entries.length === 0 ? (
          <li className="text-sm text-muted-foreground">
            {filter
              ? t('orchestration.run.filter.empty', 'No activity for this task yet.')
              : t('orchestration.run.timelineEmpty', 'Nothing has happened yet.')}
          </li>
        ) : null}
        {entries.map((entry) => {
          const actor = entry.kind === 'clarify' ? entry.asker : entry.actor
          const group =
            entry.kind === 'event' && entry.dispatches && entry.dispatches.length > 1
              ? entry.dispatches
              : null
          const answered = entry.kind === 'clarify' && entry.status === 'answered'
          return (
            <li
              key={entry.key}
              data-run-entry={entry.key}
              className={cn(
                '-mx-2 flex gap-3 rounded-md px-2 py-1 transition-colors',
                highlightKey === entry.key && 'bg-accent/60'
              )}
            >
              <RunAvatar actor={actor} className="size-6 text-2xs" />
              <div className="min-w-0 flex-1">
                {group && entry.kind === 'event' ? (
                  <Collapsible>
                    <CollapsibleTrigger variant="row">
                      <span className="text-xs">
                        {actor.name} · {entry.text}
                      </span>
                      <ChevronDown
                        className="size-3.5 shrink-0 group-data-[state=open]:rotate-180"
                        aria-hidden="true"
                      />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className="space-y-1 text-xs wrap-anywhere">
                        {group.map((item) => (
                          <li key={item.key}>
                            <span className="text-muted-foreground">
                              {clockTime(item.at, locale)} ·{' '}
                            </span>
                            {item.text}
                          </li>
                        ))}
                      </ul>
                    </CollapsibleContent>
                  </Collapsible>
                ) : answered ? null : (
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
                          ? t('orchestration.run.liveTask', 'is working on "{{task}}"', {
                              task: entry.task
                            })
                          : entry.text}
                    </span>
                    <span className="text-muted-foreground">
                      {' · '}
                      {entry.kind === 'event' && entry.since
                        ? `${clockTime(entry.since, locale)}–${clockTime(entry.at, locale)}`
                        : clockTime(entry.kind === 'live' ? entry.since : entry.at, locale)}
                    </span>
                  </div>
                )}
                {entry.kind === 'event' && entry.body ? (
                  <EventBody body={entry.body} tone={entry.tone} t={t} />
                ) : null}
                {entry.kind === 'clarify' ? (
                  <ClarifyCard
                    entry={entry}
                    delivered={
                      entry.status === 'pending' ? (deliveries?.[entry.key] ?? null) : null
                    }
                    locale={locale}
                    onAnswer={onAnswer}
                    t={t}
                  />
                ) : null}
                {entry.kind === 'live' ? (
                  <div className="mt-1.5 flex items-center gap-2 text-xs">
                    <span className="inline-flex shrink-0 text-status-info">
                      <LoadingSpinner className="size-3" />
                    </span>
                    <span className="min-w-0 truncate">{entry.text}</span>
                    {entry.since ? (
                      <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                        {formatElapsed(entry.since, now)}
                      </span>
                    ) : null}
                    {entry.handle && onFocusAgent ? (
                      <Button
                        type="button"
                        size="inlineText"
                        variant="link-muted"
                        className="ml-auto shrink-0"
                        onClick={() => onFocusAgent(entry.handle!)}
                      >
                        {t('orchestration.run.inspectAgent', 'Inspect')}
                        <ArrowUpRight className="size-3" aria-hidden="true" />
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </li>
          )
        })}
      </ol>
      {seen !== null ? (
        <div className="sticky bottom-3 flex h-0 justify-end pr-3">
          <Button
            type="button"
            size="xs"
            variant="secondary-pill"
            className="-translate-y-full"
            onClick={() =>
              bodyRef.current
                ?.querySelector('ol')
                ?.scrollIntoView({ block: 'end', behavior: motionSafeScrollBehavior() })
            }
          >
            <ArrowDown aria-hidden="true" />
            {t('components.native-chat.jumpToLatest', 'Jump to latest')}
            {unread > 0 ? <span className="tabular-nums">+{unread}</span> : null}
          </Button>
        </div>
      ) : null}
    </RunPanel>
  )
}
