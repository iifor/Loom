import React from 'react'
import { CheckCircle2, ChevronDown, ChevronRight, FileDiff, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { stageAgentLabel } from '@/lib/orchestration/collaboration-flows'
import type { NativeChatCollaborationView } from './native-chat-collaboration-model'

export function NativeChatCollaborationAcceptanceCard({
  view,
  onAcceptRun,
  onOpenDiff,
  onSendBackRun
}: {
  view: NativeChatCollaborationView
  onAcceptRun: () => void
  onOpenDiff: () => void
  onSendBackRun: (feedback: string, targetTaskId?: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [expandedTaskId, setExpandedTaskId] = React.useState<string | null>(null)
  const [sendBackOpen, setSendBackOpen] = React.useState(false)
  const [sendBackText, setSendBackText] = React.useState('')
  const [targetTaskId, setTargetTaskId] = React.useState<string>('')

  return (
    <div data-native-chat-collaboration-acceptance="" className="shrink-0 px-3 pb-2 sm:px-4">
      <div className="mx-auto w-full max-w-(--chat-content-max-width) space-y-2 rounded-lg border border-status-success-border bg-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <CheckCircle2 className="size-3.5 shrink-0 text-status-success" aria-hidden />
            <span>
              {t(
                'components.native-chat.collaboration.acceptanceTitle',
                'Collaboration ready for acceptance'
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {view.sendBackCount > 0 ? (
              <span className="rounded bg-status-success-background px-1.5 py-0.5 text-3xs font-medium text-status-success">
                {t(
                  'components.native-chat.collaboration.verifiedAfterSendBacks',
                  'Verified after {{count}} revision(s)',
                  { count: view.sendBackCount }
                )}
              </span>
            ) : view.distinctAgents.length > 1 ? (
              <span className="rounded bg-status-success-background px-1.5 py-0.5 text-3xs font-medium text-status-success">
                {t(
                  'components.native-chat.collaboration.crossModelVerified',
                  'Cross-model verified'
                )}
              </span>
            ) : null}
            <span className="font-mono text-2xs text-muted-foreground">
              {view.completedCount}/{view.tasks.length}
            </span>
          </div>
        </div>

        <div className="space-y-1">
          {view.tasks.map((task) => {
            const hasResult = Boolean(task.result?.trim())
            const expanded = expandedTaskId === task.id
            return (
              <div key={task.id} className="rounded-md bg-background/60 px-2 py-1">
                <button
                  type="button"
                  disabled={!hasResult}
                  onClick={() => setExpandedTaskId(expanded ? null : task.id)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 text-left text-xs disabled:cursor-default"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {hasResult ? (
                      expanded ? (
                        <ChevronDown
                          className="size-3 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      ) : (
                        <ChevronRight
                          className="size-3 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      )
                    ) : (
                      <span className="text-status-success" aria-hidden>
                        ✓
                      </span>
                    )}
                    <span className="truncate text-foreground">{task.title}</span>
                  </span>
                  {task.agent ? (
                    <span className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-3xs text-muted-foreground">
                      {stageAgentLabel(task.agent)}
                    </span>
                  ) : null}
                </button>
                {expanded && task.result ? (
                  <div className="mt-1.5 rounded bg-muted/70 px-2 py-1.5 text-2xs whitespace-pre-wrap text-muted-foreground">
                    {task.result}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>

        {sendBackOpen ? (
          <form
            className="space-y-1.5"
            onSubmit={(event) => {
              event.preventDefault()
              const trimmed = sendBackText.trim()
              if (!trimmed) {
                return
              }
              onSendBackRun(trimmed, targetTaskId || undefined)
              setSendBackText('')
              setTargetTaskId('')
              setSendBackOpen(false)
            }}
          >
            <div className="flex flex-wrap items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant={targetTaskId === '' ? 'secondary' : 'ghost'}
                onClick={() => setTargetTaskId('')}
              >
                {t('components.native-chat.collaboration.sendBackAll', 'All tasks')}
              </Button>
              {view.tasks.map((task) => (
                <Button
                  key={task.id}
                  type="button"
                  size="xs"
                  variant={targetTaskId === task.id ? 'secondary' : 'ghost'}
                  onClick={() => setTargetTaskId(task.id)}
                >
                  <span className="max-w-32 truncate">{task.title}</span>
                </Button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <Input
                density="compact"
                value={sendBackText}
                onChange={(event) => setSendBackText(event.target.value)}
                placeholder={t(
                  'components.native-chat.collaboration.sendBackPlaceholder',
                  'Describe what needs to be revised...'
                )}
              />
              <Button type="submit" size="xs" disabled={!sendBackText.trim()}>
                {t('components.native-chat.collaboration.sendBackSubmit', 'Send back')}
              </Button>
            </div>
          </form>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="xs" onClick={onAcceptRun}>
            {t('components.native-chat.collaboration.acceptButton', 'Accept result')}
          </Button>
          <Button type="button" variant="outline" size="xs" onClick={onOpenDiff}>
            <FileDiff className="size-3" aria-hidden />
            <span>{t('components.native-chat.collaboration.reviewDiff', 'Review diff')}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => setSendBackOpen((prev) => !prev)}
          >
            <RotateCcw className="size-3" aria-hidden />
            <span>
              {t('components.native-chat.collaboration.requestChanges', 'Request changes')}
            </span>
          </Button>
        </div>
      </div>
    </div>
  )
}
