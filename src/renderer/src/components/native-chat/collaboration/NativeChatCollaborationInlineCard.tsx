import React from 'react'
import { AlertTriangle, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { NativeChatCollaborationAcceptanceCard } from './NativeChatCollaborationAcceptanceCard'
import { NativeChatCollaborationPlanCard } from './NativeChatCollaborationPlanCard'
import type { NativeChatCollaborationView } from './native-chat-collaboration-model'

export function NativeChatCollaborationInlineCard({
  view,
  accepted,
  planConfirmed,
  availableAgents,
  resolvingGateId,
  onConfirmPlan,
  onAdjustPlan,
  onResolveGate,
  onAcceptRun,
  onOpenDiff,
  onSendBackRun
}: {
  view: NativeChatCollaborationView
  accepted: boolean
  planConfirmed: boolean
  availableAgents: readonly string[]
  resolvingGateId: string | null
  onConfirmPlan: (agentOverrides: Record<string, string>) => void
  onAdjustPlan: (feedback: string) => void
  onResolveGate: (gateId: string, answer: string) => void
  onAcceptRun: () => void
  onOpenDiff: () => void
  onSendBackRun: (feedback: string, targetTaskId?: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [customReply, setCustomReply] = React.useState('')

  const activeGate = view.pendingGates[0]
  if (activeGate) {
    const busy = resolvingGateId === activeGate.id
    return (
      <div data-native-chat-collaboration-gate="" className="shrink-0 px-3 pb-2 sm:px-4">
        <div className="mx-auto w-full max-w-(--chat-content-max-width) space-y-2 rounded-lg border border-status-warning-border bg-card p-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <AlertTriangle className="size-3.5 shrink-0 text-status-warning" aria-hidden />
            <span>
              {t('components.native-chat.collaboration.decisionNeeded', 'Decision needed')}
            </span>
          </div>
          <div className="text-xs text-foreground">{activeGate.question}</div>
          {activeGate.options.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {activeGate.options.map((option, index) => (
                <Button
                  key={option}
                  type="button"
                  size="xs"
                  variant={index === 0 ? 'default' : 'outline'}
                  disabled={busy}
                  onClick={() => onResolveGate(activeGate.id, option)}
                >
                  {option}
                </Button>
              ))}
            </div>
          ) : null}
          <form
            className="flex items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault()
              const trimmed = customReply.trim()
              if (!trimmed || busy) {
                return
              }
              onResolveGate(activeGate.id, trimmed)
              setCustomReply('')
            }}
          >
            <Input
              density="compact"
              value={customReply}
              disabled={busy}
              onChange={(event) => setCustomReply(event.target.value)}
              placeholder={t(
                'components.native-chat.collaboration.customDecisionPlaceholder',
                'Or enter a custom decision...'
              )}
            />
            <Button
              type="submit"
              size="icon-xs"
              disabled={busy || !customReply.trim()}
              aria-label={t('components.native-chat.collaboration.sendDecision', 'Send decision')}
            >
              <Send className="size-3" aria-hidden />
            </Button>
          </form>
        </div>
      </div>
    )
  }

  if (view.awaitingPlanApproval && !planConfirmed) {
    return (
      <NativeChatCollaborationPlanCard
        tasks={view.tasks}
        availableAgents={availableAgents}
        onConfirm={onConfirmPlan}
        onAdjust={onAdjustPlan}
      />
    )
  }

  if (!view.allCompleted || accepted) {
    return null
  }

  return (
    <NativeChatCollaborationAcceptanceCard
      view={view}
      onAcceptRun={onAcceptRun}
      onOpenDiff={onOpenDiff}
      onSendBackRun={onSendBackRun}
    />
  )
}
