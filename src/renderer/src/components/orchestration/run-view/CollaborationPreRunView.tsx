import React from 'react'
import { Check } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { preRunSteps } from './run-view-model'
import { RunStepper } from './RunStepper'

export type CollaborationStageRow = {
  key: string
  name: string
  agent: string
  /** Why another agent does it, such as the chosen one not being installed. */
  note?: string
  instructions?: string
  doneCriteria?: string
  sendBack?: string
  fixed?: boolean
}

function StageRow({
  row,
  index
}: {
  row: CollaborationStageRow
  index: number
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <li className="flex gap-3 py-2.5">
      <span className="flex size-5 flex-none items-center justify-center rounded-full bg-muted text-2xs font-semibold text-muted-foreground">
        {index + 1}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{row.name}</span>
          {row.fixed ? (
            <span className="rounded-full bg-muted px-1.5 text-2xs text-muted-foreground">
              {t('orchestration.collab.fixedStage', 'Always')}
            </span>
          ) : null}
          <span className="flex-1" />
          <span className="truncate text-xs">{row.agent}</span>
        </div>
        {row.note ? <p className="text-xs text-status-warning-text">{row.note}</p> : null}
        {row.instructions ? (
          <p className="line-clamp-2 text-xs text-muted-foreground">{row.instructions}</p>
        ) : null}
        {row.doneCriteria ? (
          <p className="text-xs text-muted-foreground">
            {t('orchestration.collab.doneWhen', 'Done when')}: {row.doneCriteria}
          </p>
        ) : null}
        {row.sendBack ? <p className="text-xs text-muted-foreground">{row.sendBack}</p> : null}
      </div>
    </li>
  )
}

/** The collaboration tab before its chat has created a Run: the flow, stop rules and what comes next. */
export function CollaborationPreRunView({
  flowName,
  stages
}: {
  flowName: string
  stages: CollaborationStageRow[]
}): React.JSX.Element {
  const t = useTranslate()
  const stops = [
    t('orchestration.collab.stop.plan', 'Confirm the plan before building'),
    t('orchestration.collab.stop.disagree', 'Agents still disagree after 3 rounds'),
    t('orchestration.collab.stop.returned', 'Work is sent back more times than its stage allows'),
    t('orchestration.collab.stop.scope', 'Work goes beyond the confirmed request')
  ]
  return (
    <div className="scrollbar-sleek h-full overflow-y-auto bg-background">
      <header className="flex flex-col gap-3 border-b border-border px-6 pt-4 pb-3.5">
        <div className="flex items-center gap-2">
          <h1 className="text-base font-semibold text-muted-foreground">
            {t('orchestration.collab.newTitle', 'New collaboration · request not confirmed yet')}
          </h1>
          <span className="inline-flex h-5 items-center rounded-full bg-muted px-2 text-xs font-medium">
            {t('orchestration.collab.understanding', 'Understanding the request')}
          </span>
        </div>
        <RunStepper steps={preRunSteps(t)} />
      </header>
      <div className="flex max-w-3xl flex-col gap-4 p-4">
        <section className="rounded-lg border border-border bg-card px-4 py-3.5">
          <h2 className="text-sm font-semibold">
            {t('orchestration.collab.flowTitle', 'Flow · {{name}}', { name: flowName })}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t(
              'orchestration.collab.flowHint',
              'To change a stage for this collaboration, tell the coordinator in the chat. Edit flows in Settings > Orchestration.'
            )}
          </p>
          <ol className="mt-1 divide-y divide-border">
            {stages.map((row, index) => (
              <StageRow key={row.key} row={row} index={index} />
            ))}
          </ol>
        </section>
        <section className="rounded-lg border border-border bg-card px-4 py-3.5">
          <h2 className="text-sm font-semibold">
            {t('orchestration.collab.stops', 'Stops to ask you when')}
          </h2>
          <ul className="mt-2.5 flex flex-wrap gap-1.5">
            {stops.map((stop) => (
              <li
                key={stop}
                className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs"
              >
                <Check className="size-3" aria-hidden="true" />
                {stop}
              </li>
            ))}
          </ul>
        </section>
        <section className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-border px-4 py-7 text-center">
          <p className="text-sm font-medium">
            {t(
              'orchestration.collab.emptyTitle',
              'Once you confirm the request, the coordinator splits it into tasks here'
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              'orchestration.collab.emptyText',
              'What each agent does, who asked whom, and how it was settled will appear here as it happens.'
            )}
          </p>
        </section>
      </div>
    </div>
  )
}
