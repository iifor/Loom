import React, { useMemo, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { RunActivitySnapshot } from './run-activity-types'
import { formatElapsed, runAgentRows, runStatus, runSteps, runTaskRows } from './run-view-model'
import { runTimeline } from './run-timeline-model'
import { RunStepper } from './RunStepper'
import { RunAgentPanel, RunTaskPanel } from './RunSidePanels'
import { RunTimelinePanel } from './RunTimelinePanel'
import { RunStatusBadge } from './run-view-parts'

const HIGHLIGHT_MS = 1600

export function RunViewBody({
  snapshot,
  now,
  onAnswerInChat
}: {
  snapshot: RunActivitySnapshot
  now: number
  onAnswerInChat: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const scrollRef = useRef<HTMLDivElement>(null)
  const [highlightKey, setHighlightKey] = useState<string | null>(null)
  const status = runStatus(snapshot)
  const steps = useMemo(() => runSteps(snapshot, t), [snapshot, t])
  const tasks = useMemo(() => runTaskRows(snapshot, t), [snapshot, t])
  const agents = useMemo(() => runAgentRows(snapshot, t), [snapshot, t])
  const timeline = useMemo(() => runTimeline(snapshot, t), [snapshot, t])
  const waitingForYou = timeline.filter(
    (entry) =>
      entry.kind === 'clarify' && entry.status === 'pending' && entry.answerer.role === 'you'
  )
  const done = snapshot.tasks.filter((task) => task.status === 'completed').length

  const reveal = (key: string | undefined): void => {
    if (!key) {
      return
    }
    scrollRef.current
      ?.querySelector(`[data-run-entry="${CSS.escape(key)}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setHighlightKey(key)
    window.setTimeout(() => setHighlightKey((k) => (k === key ? null : k)), HIGHLIGHT_MS)
  }
  const revealTask = (taskId: string): void => {
    const forTask = timeline.filter((entry) => entry.taskId === taskId)
    const pending = forTask.find((entry) => entry.kind === 'clarify' && entry.status === 'pending')
    reveal((pending ?? forTask.at(-1))?.key)
  }

  return (
    <div ref={scrollRef} className="scrollbar-sleek h-full overflow-y-auto bg-background">
      <header className="flex flex-col gap-3 border-b border-border px-6 pt-4 pb-3.5">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="line-clamp-2 text-base font-semibold">{snapshot.run.objective}</h1>
              <RunStatusBadge status={status} t={t} />
              {waitingForYou.length > 0 ? (
                <button
                  type="button"
                  onClick={() => reveal(waitingForYou[0].key)}
                  className="inline-flex h-5 items-center gap-1 rounded-full bg-status-warning-background px-2 text-xs font-medium text-status-warning-text hover:underline"
                >
                  {t('orchestration.run.attention', '{{count}} questions for you', {
                    count: waitingForYou.length
                  })}
                  <ArrowRight className="size-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                'orchestration.run.meta',
                'Running for {{elapsed}} · {{done}}/{{total}} tasks done',
                {
                  elapsed: formatElapsed(snapshot.run.created_at, now),
                  done,
                  total: snapshot.tasks.length
                }
              )}
            </p>
          </div>
        </div>
        <RunStepper steps={steps} />
      </header>
      <div className="flex items-start gap-4 p-4">
        <RunTaskPanel
          rows={tasks}
          loadingMore={status === 'planning'}
          onSelectTask={revealTask}
          t={t}
        />
        <RunTimelinePanel
          entries={timeline}
          highlightKey={highlightKey}
          now={now}
          onAnswerInChat={onAnswerInChat}
          t={t}
        />
        <RunAgentPanel rows={agents} now={now} t={t} />
      </div>
    </div>
  )
}
