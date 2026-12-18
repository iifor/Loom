import { useState } from 'react'
import { Lock, Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { CollaborationFlow } from '../../../../../shared/orchestration/collaboration-flow'
import { CollaborationStageEditor } from './CollaborationStageEditor'
import { moveStage, newCollaborationStage, removeStage } from './collaboration-flow-edits'

function FixedStage({ label }: { label: string }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center gap-2 rounded-lg border border-dashed border-border/80 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
      <Lock className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
      <span className="font-medium text-foreground">{label}</span>
      <span className="flex-1" />
      <span>{t('orchestration.flow.fixedByCoordinator', 'Always done by the coordinator')}</span>
    </div>
  )
}

/** Edits a copy of one flow; nothing is saved until Save. */
export function CollaborationFlowEditorDialog({
  flow,
  onSave,
  onClose
}: {
  flow: CollaborationFlow
  onSave: (flow: CollaborationFlow) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [draft, setDraft] = useState(flow)
  const [expandedStageId, setExpandedStageId] = useState<string | null>(flow.stages[0]?.id ?? null)
  const stages = draft.stages
  const canSave = draft.name.trim().length > 0 && stages.every((stage) => stage.name.trim())

  const handleAddStage = (): void => {
    const added = newCollaborationStage()
    setDraft({ ...draft, stages: [...stages, added] })
    setExpandedStageId(added.id)
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        surface="panel"
        showCloseButton
        className="flex h-[min(84vh,46rem)] max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-[700px]"
      >
        <div className="shrink-0 border-b border-border/60 px-6 py-4 pr-12">
          <DialogHeader>
            <DialogTitle>
              {t('orchestration.flow.editTitle', 'Edit collaboration flow')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'orchestration.flow.editDescription',
                'Stages run in order after the request is confirmed. Each stage’s instructions go to its agent with every task.'
              )}
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek px-6 py-4">
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_2fr]">
              <div className="flex flex-col gap-1.5">
                <Label variant="dialog-field">{t('orchestration.flow.name', 'Name')}</Label>
                <Input
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  className="h-8"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label variant="dialog-field">
                  {t('orchestration.flow.description', 'When to use it')}
                </Label>
                <Input
                  value={draft.description}
                  onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                  className="h-8"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label variant="dialog-field">
                {t('orchestration.flow.coordination', 'How the coordinator runs it')}
              </Label>
              <Textarea
                value={draft.coordination}
                onChange={(event) => setDraft({ ...draft, coordination: event.target.value })}
                rows={3}
                placeholder={t(
                  'orchestration.flow.coordinationPlaceholder',
                  'Optional. Told to the coordinator only, such as which stages repeat and when the flow ends.'
                )}
              />
            </div>

            <div className="flex flex-col gap-2.5">
              <FixedStage label={t('orchestration.run.step.intake', 'Confirm request')} />
              {stages.map((stage, index) => (
                <CollaborationStageEditor
                  key={stage.id}
                  stage={stage}
                  index={index}
                  count={stages.length}
                  others={stages.filter((other) => other.id !== stage.id)}
                  expanded={expandedStageId === stage.id}
                  onToggleExpanded={() =>
                    setExpandedStageId((current) => (current === stage.id ? null : stage.id))
                  }
                  onChange={(next) =>
                    setDraft({
                      ...draft,
                      stages: stages.map((s) => (s.id === next.id ? next : s))
                    })
                  }
                  onMove={(by) => setDraft({ ...draft, stages: moveStage(stages, index, by) })}
                  onRemove={() => {
                    const nextStages = removeStage(stages, stage.id)
                    setDraft({ ...draft, stages: nextStages })
                    if (expandedStageId === stage.id) {
                      setExpandedStageId(nextStages[Math.max(0, index - 1)]?.id ?? null)
                    }
                  }}
                />
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full justify-center"
                onClick={handleAddStage}
              >
                <Plus className="size-3.5" />
                {t('orchestration.flow.addStage', 'Add stage')}
              </Button>
              <FixedStage label={t('orchestration.run.step.accept', 'Accept')} />
            </div>
          </div>
        </div>

        <DialogFooter variant="bar" className="shrink-0">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t('orchestration.flow.cancel', 'Cancel')}
          </Button>
          <Button type="button" size="sm" disabled={!canSave} onClick={() => onSave(draft)}>
            {t('orchestration.flow.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
