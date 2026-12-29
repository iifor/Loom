import React from 'react'
import { PanelRight, PanelRightClose } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatCollaborationView } from './native-chat-collaboration-model'

export function NativeChatCollaborationBar({
  view,
  accepted,
  drawerOpen,
  onToggleDrawer
}: {
  view: NativeChatCollaborationView
  accepted: boolean
  drawerOpen: boolean
  onToggleDrawer: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const attentionCount = view.pendingGates.length + view.pendingQuestions.length
  const dotClass =
    attentionCount > 0 || view.awaitingPlanApproval
      ? 'bg-status-warning'
      : view.failedCount > 0
        ? 'bg-destructive'
        : view.allCompleted
          ? 'bg-status-success'
          : 'bg-status-info'

  const summary =
    attentionCount > 0
      ? t(
          'components.native-chat.collaboration.barAttention',
          'Collaboration · {{count}} item(s) need your decision',
          { count: attentionCount }
        )
      : view.awaitingPlanApproval
        ? t(
            'components.native-chat.collaboration.barPlanGate',
            'Plan Gate · {{count}} task(s) awaiting confirmation',
            { count: view.tasks.length }
          )
        : view.allCompleted && accepted
          ? t(
              'components.native-chat.collaboration.barAccepted',
              'Collaboration accepted · {{done}}/{{total}} tasks',
              { done: view.completedCount, total: view.tasks.length }
            )
          : view.allCompleted
            ? t(
                'components.native-chat.collaboration.barReadyToAccept',
                'Ready for acceptance · {{done}}/{{total}} tasks completed',
                { done: view.completedCount, total: view.tasks.length }
              )
            : t(
                'components.native-chat.collaboration.barRunning',
                'Collaborating · {{done}}/{{total}} done · {{running}} active',
                {
                  done: view.completedCount,
                  total: view.tasks.length,
                  running: view.runningCount
                }
              )

  return (
    <div
      data-native-chat-collaboration-bar=""
      className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 text-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className={cn('size-2 shrink-0 rounded-full', dotClass)} aria-hidden />
        <span className="truncate font-medium text-foreground">{summary}</span>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        data-native-chat-collaboration-drawer-toggle=""
        onClick={onToggleDrawer}
      >
        {drawerOpen ? (
          <PanelRightClose className="size-3.5" aria-hidden />
        ) : (
          <PanelRight className="size-3.5" aria-hidden />
        )}
        <span>
          {t('components.native-chat.collaboration.tasksButton', 'Tasks ({{count}})', {
            count: view.tasks.length
          })}
        </span>
      </Button>
    </div>
  )
}
