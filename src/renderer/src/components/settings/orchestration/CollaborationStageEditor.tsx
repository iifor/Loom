import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'
import {
  COLLABORATION_COORDINATOR_AGENT,
  type CollaborationStage
} from '../../../../../shared/orchestration/collaboration-flow'

const NO_SEND_BACK = 'none'

function Field({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label variant="dialog-field">{label}</Label>
      {children}
    </div>
  )
}

export function CollaborationStageEditor({
  stage,
  index,
  count,
  others,
  onChange,
  onMove,
  onRemove
}: {
  stage: CollaborationStage
  index: number
  count: number
  /** The other stages, as send-back targets. */
  others: readonly CollaborationStage[]
  onChange: (stage: CollaborationStage) => void
  onMove: (by: -1 | 1) => void
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const set = (patch: Partial<CollaborationStage>) => onChange({ ...stage, ...patch })
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3">
      <div className="flex items-center gap-2">
        <span className="flex size-5 flex-none items-center justify-center rounded-full bg-muted text-2xs font-semibold text-muted-foreground">
          {index + 1}
        </span>
        <Input
          value={stage.name}
          onChange={(event) => set({ name: event.target.value })}
          aria-label={t('orchestration.flow.stageName', 'Stage name')}
          className="h-8 flex-1"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={index === 0}
          onClick={() => onMove(-1)}
          aria-label={t('orchestration.flow.moveUp', 'Move up')}
        >
          <ArrowUp />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={index === count - 1}
          onClick={() => onMove(1)}
          aria-label={t('orchestration.flow.moveDown', 'Move down')}
        >
          <ArrowDown />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={count === 1}
          onClick={onRemove}
          aria-label={t('orchestration.flow.removeStage', 'Remove stage')}
        >
          <Trash2 />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('orchestration.flow.agent', 'Done by')}>
          <Select value={stage.agent} onValueChange={(agent) => set({ agent })}>
            <SelectTrigger size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={COLLABORATION_COORDINATOR_AGENT}>
                {t('orchestration.collab.coordinatorAgent', 'Coordinator')}
              </SelectItem>
              {getAgentCatalog().map((agent) => (
                <SelectItem key={agent.id} value={agent.id}>
                  {agent.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t('orchestration.flow.fallback', 'If not installed')}>
          <Select
            value={stage.fallback}
            disabled={stage.agent === COLLABORATION_COORDINATOR_AGENT}
            onValueChange={(fallback) =>
              set({ fallback: fallback === 'stop' ? 'stop' : 'coordinator' })
            }
          >
            <SelectTrigger size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="coordinator">
                {t('orchestration.flow.fallbackCoordinator', 'The coordinator does it')}
              </SelectItem>
              <SelectItem value="stop">
                {t('orchestration.flow.fallbackStop', 'Stop and ask me')}
              </SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field label={t('orchestration.flow.instructions', 'Instructions for this stage')}>
        <Textarea
          value={stage.instructions}
          onChange={(event) => set({ instructions: event.target.value })}
          rows={3}
          placeholder={t(
            'orchestration.flow.instructionsPlaceholder',
            'Sent to the agent with each of its tasks'
          )}
        />
      </Field>
      <Field label={t('orchestration.flow.doneCriteria', 'Done when')}>
        <Input
          value={stage.doneCriteria}
          onChange={(event) => set({ doneCriteria: event.target.value })}
          className="h-8"
        />
      </Field>
      <div className="grid grid-cols-[1fr_auto] gap-3">
        <Field label={t('orchestration.flow.sendBackTo', 'When it finds problems, send back')}>
          <Select
            value={stage.sendBackTo ?? NO_SEND_BACK}
            onValueChange={(value) => set({ sendBackTo: value === NO_SEND_BACK ? null : value })}
          >
            <SelectTrigger size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_SEND_BACK}>
                {t('orchestration.flow.noSendBack', 'Nothing')}
              </SelectItem>
              {others.map((other) => (
                <SelectItem key={other.id} value={other.id}>
                  {other.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t('orchestration.flow.maxSendBacks', 'At most')}>
          <Input
            type="number"
            min={1}
            max={9}
            value={stage.maxSendBacks}
            disabled={!stage.sendBackTo}
            onChange={(event) =>
              set({ maxSendBacks: Math.min(9, Math.max(1, Number(event.target.value) || 1)) })
            }
            className="h-8 w-20"
          />
        </Field>
      </div>
    </div>
  )
}
