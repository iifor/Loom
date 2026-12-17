import React, { useId, useState } from 'react'
import { ChevronRight, Copy } from 'lucide-react'
import { toast } from 'sonner'
import {
  pipelineBriefMarkdown,
  pipelineKindLabel,
  pipelinePriorityLabel
} from '../../../../shared/pipelines/pipeline-brief-text'
import type { PipelineBrief } from '../../../../shared/pipelines/pipeline-records'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

function Field({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="grid gap-1 @min-[40rem]/rail-page:grid-cols-[7rem_minmax(0,1fr)] @min-[40rem]/rail-page:gap-3">
      <dt className="text-xs text-muted-foreground @min-[40rem]/rail-page:pt-0.5">{label}</dt>
      <dd className="min-w-0 text-sm [overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

function Lines({ items }: { items: readonly string[] }): React.JSX.Element {
  return (
    <ul className="list-disc space-y-0.5 pl-4">
      {[...new Set(items)].map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  )
}

export function PipelineBriefCard({
  brief,
  others,
  chosen,
  onChosen,
  defaultOpen
}: {
  brief: PipelineBrief
  /** The round's briefs, to name what this one waits for. */
  others: readonly PipelineBrief[]
  chosen?: boolean
  /** Present while the owner is choosing. */
  onChosen?: (chosen: boolean) => void
  defaultOpen: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(defaultOpen)
  const detailsId = useId()
  const { content } = brief
  const after = brief.dependsOn.flatMap(
    (uid) => others.find((other) => other.uid === uid)?.content.title ?? []
  )
  const copy = async (): Promise<void> => {
    try {
      await window.api.ui.writeClipboardText(pipelineBriefMarkdown(brief, t))
      toast.success(t('pipelines.brief.copied', 'Requirement copied'))
    } catch {
      toast.error(t('pipelines.brief.copyFailed', "Couldn't copy the requirement"))
    }
  }
  return (
    <li className="rounded-lg border border-border bg-card text-card-foreground">
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        {onChosen ? (
          <Checkbox
            checked={chosen}
            onCheckedChange={(next) => onChosen(next === true)}
            aria-label={t('pipelines.brief.choose', 'Choose {{title}}', { title: content.title })}
          />
        ) : null}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <ChevronRight
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
              open && 'rotate-90'
            )}
          />
          <span className="min-w-0 truncate text-sm font-medium">{content.title}</span>
        </button>
        <div className="flex shrink-0 items-center gap-1.5">
          {content.kinds.map((kind) => (
            <Badge key={kind} variant="compactMuted">
              {pipelineKindLabel(kind, t)}
            </Badge>
          ))}
          <Badge variant={content.priority === 'high' ? 'default' : 'secondary'}>
            {pipelinePriorityLabel(content.priority, t)}
          </Badge>
          {brief.status === 'confirmed' ? (
            <Button variant="outline" size="xs" onClick={() => void copy()}>
              <Copy className="size-3.5" />
              {t('pipelines.brief.copy', 'Copy requirement')}
            </Button>
          ) : null}
        </div>
      </div>
      {open ? (
        <dl id={detailsId} className="space-y-2.5 border-t border-border px-3 py-3">
          {brief.returnNote ? (
            <Field label={t('pipelines.brief.returned', 'Why it came back')}>
              <span className="whitespace-pre-wrap">{brief.returnNote}</span>
            </Field>
          ) : null}
          <Field label={t('pipelines.brief.goal', 'Goal')}>{content.goal}</Field>
          <Field label={t('pipelines.brief.evidence', 'Based on')}>
            <Lines
              items={brief.evidence.map(
                (item) =>
                  `${t('pipelines.brief.evidenceItem', 'Round {{round}} #{{number}}', {
                    round: item.cycleNumber,
                    number: item.number
                  })} · ${item.title ?? item.text}`
              )}
            />
          </Field>
          <Field label={t('pipelines.brief.scope', 'To do')}>
            <Lines items={content.scope} />
          </Field>
          {content.outOfScope.length > 0 ? (
            <Field label={t('pipelines.brief.outOfScope', 'Not to do')}>
              <Lines items={content.outOfScope} />
            </Field>
          ) : null}
          <Field label={t('pipelines.brief.acceptance', 'Acceptance')}>
            <Lines items={content.acceptance} />
          </Field>
          <Field label={t('pipelines.brief.priority', 'Priority')}>
            {pipelinePriorityLabel(content.priority, t)} · {content.priorityReason}
          </Field>
          {content.schedule || after.length > 0 ? (
            <Field label={t('pipelines.brief.schedule', 'When')}>
              {[
                content.schedule,
                after.length > 0
                  ? t('pipelines.brief.after', 'After {{titles}}', { titles: after.join(', ') })
                  : ''
              ]
                .filter(Boolean)
                .join(' · ')}
            </Field>
          ) : null}
          {content.disputes.length > 0 ? (
            <Field label={t('pipelines.brief.disputes', 'Still disputed')}>
              <Lines items={content.disputes} />
            </Field>
          ) : null}
        </dl>
      ) : null}
    </li>
  )
}
