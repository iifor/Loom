import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
    <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
      <span className="font-medium text-foreground">{label}</span>
      <span className="flex-1" />
      {t('orchestration.flow.fixedByCoordinator', 'Always done by the coordinator')}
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
  const stages = draft.stages
  const canSave = draft.name.trim().length > 0 && stages.every((stage) => stage.name.trim())
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent size="review" scrollable>
        <DialogHeader>
          <DialogTitle>{t('orchestration.flow.editTitle', 'Edit collaboration flow')}</DialogTitle>
          <DialogDescription>
            {t(
              'orchestration.flow.editDescription',
              'Stages run in order after the request is confirmed. Each stage’s instructions go to its agent with every task.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-[1fr_2fr] gap-3">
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
          <div className="flex flex-col gap-2">
            <FixedStage label={t('orchestration.run.step.intake', 'Confirm request')} />
            {stages.map((stage, index) => (
              <CollaborationStageEditor
                key={stage.id}
                stage={stage}
                index={index}
                count={stages.length}
                others={stages.filter((other) => other.id !== stage.id)}
                onChange={(next) =>
                  setDraft({ ...draft, stages: stages.map((s) => (s.id === next.id ? next : s)) })
                }
                onMove={(by) => setDraft({ ...draft, stages: moveStage(stages, index, by) })}
                onRemove={() => setDraft({ ...draft, stages: removeStage(stages, stage.id) })}
              />
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              onClick={() => setDraft({ ...draft, stages: [...stages, newCollaborationStage()] })}
            >
              <Plus />
              {t('orchestration.flow.addStage', 'Add stage')}
            </Button>
            <FixedStage label={t('orchestration.run.step.accept', 'Accept')} />
          </div>
        </div>
        <DialogFooter>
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
