import React from 'react'
import { RotateCcw, Send, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { stageAgentLabel } from '@/lib/orchestration/collaboration-flows'
import type { CollaborationDagTask } from './native-chat-collaboration-model'
import type { RunTaskStatus } from '@/components/orchestration/run-view/run-activity-types'

function statusTone(status: RunTaskStatus): string {
  switch (status) {
    case 'completed':
      return 'text-status-success'
    case 'dispatched':
      return 'text-status-info'
    case 'blocked':
      return 'text-status-warning'
    case 'failed':
      return 'text-destructive'
    case 'pending':
    case 'ready':
      return 'text-muted-foreground'
  }
}

export function NativeChatCollaborationDrawer({
  tasks,
  availableAgents,
  onSteerTask,
  onRetryTask,
  onClose
}: {
  tasks: readonly CollaborationDagTask[]
  availableAgents: readonly string[]
  onSteerTask: (taskId: string, instruction: string) => void
  onRetryTask: (taskId: string, agentOverride?: string) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [selectedId, setSelectedId] = React.useState<string | null>(tasks[0]?.id ?? null)
  const [steerDraft, setSteerDraft] = React.useState('')
  const [retryAgentByTask, setRetryAgentByTask] = React.useState<Record<string, string>>({})

  const selected = tasks.find((task) => task.id === selectedId) ?? tasks[0] ?? null
  const agentPool =
    availableAgents.length > 0 ? availableAgents : (['claude', 'codex', 'gemini'] as const)
  const selectedRetryAgent = selected
    ? (retryAgentByTask[selected.id] ?? selected.agent ?? agentPool[0] ?? 'codex')
    : undefined

  const cycleRetryAgent = (): void => {
    if (!selected) {
      return
    }
    const current = selectedRetryAgent ?? agentPool[0] ?? 'codex'
    const next = agentPool[(agentPool.indexOf(current) + 1) % agentPool.length] ?? current
    setRetryAgentByTask((prev) => ({ ...prev, [selected.id]: next }))
  }

  const statusLabels: Record<RunTaskStatus, string> = {
    pending: t('components.native-chat.collaboration.statusPending', 'Waiting'),
    ready: t('components.native-chat.collaboration.statusReady', 'Ready'),
    dispatched: t('components.native-chat.collaboration.statusRunning', 'Running'),
    completed: t('components.native-chat.collaboration.statusDone', 'Done'),
    failed: t('components.native-chat.collaboration.statusFailed', 'Failed'),
    blocked: t('components.native-chat.collaboration.statusBlocked', 'Blocked')
  }

  const handleSteerSubmit = (event: React.FormEvent): void => {
    event.preventDefault()
    const trimmed = steerDraft.trim()
    if (!selected || !trimmed) {
      return
    }
    onSteerTask(selected.id, trimmed)
    setSteerDraft('')
  }

  return (
    <aside
      data-native-chat-collaboration-drawer=""
      className="flex w-72 shrink-0 flex-col border-l border-border bg-card"
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border px-2.5">
        <span className="text-xs font-semibold text-foreground">
          {t('components.native-chat.collaboration.drawerTitle', 'Task DAG')}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('components.native-chat.collaboration.closeDrawer', 'Close task drawer')}
          onClick={onClose}
        >
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
        {tasks.map((task) => {
          const active = selected?.id === task.id
          return (
            <button
              key={task.id}
              type="button"
              onClick={() => setSelectedId(task.id)}
              className={cn(
                'flex w-full cursor-pointer flex-col gap-1 rounded-md border px-2.5 py-2 text-left transition-colors',
                active
                  ? 'border-primary/60 bg-background'
                  : 'border-border bg-background/60 hover:bg-accent/50'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-xs font-medium text-foreground">
                  {task.title}
                </span>
                <span className={cn('shrink-0 text-2xs font-medium', statusTone(task.status))}>
                  {statusLabels[task.status]}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
                {task.agent ? (
                  <span className="rounded bg-muted px-1 py-0.5 font-mono text-3xs">
                    {stageAgentLabel(task.agent)}
                  </span>
                ) : null}
                {task.deps.length > 0 ? (
                  <span className="truncate font-mono text-3xs">← {task.deps.join(', ')}</span>
                ) : null}
              </div>
            </button>
          )
        })}
      </div>
      {selected ? (
        <div className="shrink-0 space-y-2 border-t border-border bg-background/70 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-semibold text-foreground">{selected.title}</span>
            <span className={cn('shrink-0 text-2xs', statusTone(selected.status))}>
              {statusLabels[selected.status]}
            </span>
          </div>
          {selected.lastFailure ? (
            <div className="rounded-md bg-destructive/10 px-2 py-1.5 font-mono text-2xs text-destructive">
              {selected.lastFailure}
            </div>
          ) : selected.progressNote ? (
            <div className="rounded-md bg-muted px-2 py-1.5 text-2xs text-muted-foreground">
              {selected.progressNote}
            </div>
          ) : selected.spec ? (
            <div className="line-clamp-3 rounded-md bg-muted/60 px-2 py-1.5 text-2xs text-muted-foreground">
              {selected.spec}
            </div>
          ) : null}
          <form onSubmit={handleSteerSubmit} className="flex items-center gap-1.5">
            <Input
              density="compact"
              value={steerDraft}
              onChange={(event) => setSteerDraft(event.target.value)}
              placeholder={t(
                'components.native-chat.collaboration.steerPlaceholder',
                'Steer this task...'
              )}
            />
            <Button
              type="submit"
              size="icon-xs"
              disabled={!steerDraft.trim()}
              aria-label={t('components.native-chat.collaboration.steerSend', 'Send steering note')}
            >
              <Send className="size-3" aria-hidden />
            </Button>
          </form>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() =>
                onRetryTask(
                  selected.id,
                  selectedRetryAgent && selectedRetryAgent !== selected.agent
                    ? selectedRetryAgent
                    : undefined
                )
              }
            >
              <RotateCcw className="size-3" aria-hidden />
              <span>{t('components.native-chat.collaboration.retryTask', 'Retry task')}</span>
            </Button>
            {selectedRetryAgent ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={cycleRetryAgent}
                title={t(
                  'components.native-chat.collaboration.switchRetryModel',
                  'Click to switch retry provider'
                )}
              >
                <span className="font-mono text-2xs">{stageAgentLabel(selectedRetryAgent)}</span>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </aside>
  )
}
