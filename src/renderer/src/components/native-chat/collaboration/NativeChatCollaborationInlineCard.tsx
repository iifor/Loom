import React from 'react'
import { AlertTriangle, CheckCircle2, RotateCcw, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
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
  onSendBackRun: (feedback: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [customReply, setCustomReply] = React.useState('')
  const [sendBackOpen, setSendBackOpen] = React.useState(false)
  const [sendBackText, setSendBackText] = React.useState('')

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
    <div data-native-chat-collaboration-acceptance="" className="shrink-0 px-3 pb-2 sm:px-4">
      <div className="mx-auto w-full max-w-(--chat-content-max-width) space-y-2 rounded-lg border border-status-success-border bg-card p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <CheckCircle2 className="size-3.5 shrink-0 text-status-success" aria-hidden />
            <span>
              {t(
                'components.native-chat.collaboration.acceptanceTitle',
                'Collaboration ready for acceptance'
              )}
            </span>
          </div>
          <span className="font-mono text-2xs text-muted-foreground">
            {view.completedCount}/{view.tasks.length}
          </span>
        </div>
        <div className="space-y-1">
          {view.tasks.map((task) => (
            <div key={task.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="text-status-success" aria-hidden>
                ✓
              </span>
              <span className="truncate text-foreground">{task.title}</span>
            </div>
          ))}
        </div>
        {sendBackOpen ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault()
              const trimmed = sendBackText.trim()
              if (!trimmed) {
                return
              }
              onSendBackRun(trimmed)
              setSendBackText('')
              setSendBackOpen(false)
            }}
          >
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
          </form>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="xs" onClick={onAcceptRun}>
            {t('components.native-chat.collaboration.acceptButton', 'Accept result')}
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
