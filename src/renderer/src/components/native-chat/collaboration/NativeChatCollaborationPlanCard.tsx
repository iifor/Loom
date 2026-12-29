import React from 'react'
import { ListChecks, Play, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { stageAgentLabel } from '@/lib/orchestration/collaboration-flows'
import type { CollaborationDagTask } from './native-chat-collaboration-model'

const SWITCHABLE_AGENTS = ['claude', 'codex', 'gemini', 'antigravity'] as const

function nextAgent(current: string | null, pool: readonly string[]): string {
  const candidates = pool.length > 0 ? pool : SWITCHABLE_AGENTS
  if (!current) {
    return candidates[0] ?? 'codex'
  }
  const index = candidates.indexOf(current)
  return candidates[(index + 1) % candidates.length] ?? candidates[0] ?? current
}

export function NativeChatCollaborationPlanCard({
  tasks,
  availableAgents,
  onConfirm,
  onAdjust
}: {
  tasks: readonly CollaborationDagTask[]
  availableAgents: readonly string[]
  onConfirm: (agentOverrides: Record<string, string>) => void
  onAdjust: (feedback: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [overrides, setOverrides] = React.useState<Record<string, string>>({})
  const [adjustOpen, setAdjustOpen] = React.useState(false)
  const [adjustText, setAdjustText] = React.useState('')

  const agentPool = availableAgents.length > 0 ? availableAgents : SWITCHABLE_AGENTS

  const cycleTaskAgent = (task: CollaborationDagTask): void => {
    const current = overrides[task.id] ?? task.agent
    const next = nextAgent(current, agentPool)
    setOverrides((prev) => ({ ...prev, [task.id]: next }))
  }

  return (
    <div data-native-chat-collaboration-plan-gate="" className="shrink-0 px-3 pb-2 sm:px-4">
      <div className="mx-auto w-full max-w-(--chat-content-max-width) space-y-2 rounded-lg border border-status-warning-border bg-card p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <ListChecks className="size-3.5 shrink-0 text-status-warning" aria-hidden />
            <span>
              {t('components.native-chat.collaboration.planGateTitle', 'Plan Gate · Review tasks')}
            </span>
          </div>
          <span className="text-2xs text-muted-foreground">
            {t(
              'components.native-chat.collaboration.planGateHint',
              'Click a model pill to switch provider'
            )}
          </span>
        </div>
        <div className="space-y-1.5">
          {tasks.map((task) => {
            const assigned = overrides[task.id] ?? task.agent
            return (
              <div
                key={task.id}
                className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-foreground">{task.title}</div>
                  {task.deps.length > 0 ? (
                    <div className="font-mono text-3xs text-muted-foreground">
                      ← {task.deps.join(', ')}
                    </div>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  data-plan-task-model-switch={task.id}
                  onClick={() => cycleTaskAgent(task)}
                >
                  <span className="font-mono text-2xs">
                    {assigned
                      ? stageAgentLabel(assigned)
                      : t('components.native-chat.collaboration.autoModel', 'Auto')}
                  </span>
                  <RefreshCw className="size-2.5 opacity-60" aria-hidden />
                </Button>
              </div>
            )
          })}
        </div>
        {adjustOpen ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault()
              const trimmed = adjustText.trim()
              if (!trimmed) {
                return
              }
              onAdjust(trimmed)
              setAdjustText('')
              setAdjustOpen(false)
            }}
          >
            <Input
              density="compact"
              value={adjustText}
              onChange={(event) => setAdjustText(event.target.value)}
              placeholder={t(
                'components.native-chat.collaboration.adjustPlanPlaceholder',
                'Describe how to adjust the plan...'
              )}
            />
            <Button type="submit" size="xs" disabled={!adjustText.trim()}>
              {t('components.native-chat.collaboration.adjustPlanSend', 'Send')}
            </Button>
          </form>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="xs" onClick={() => onConfirm(overrides)}>
            <Play className="size-3" aria-hidden />
            <span>
              {t('components.native-chat.collaboration.confirmPlanButton', 'Confirm and start')}
            </span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => setAdjustOpen((prev) => !prev)}
          >
            {t('components.native-chat.collaboration.adjustPlanButton', 'Adjust plan')}
          </Button>
        </div>
      </div>
    </div>
  )
}
