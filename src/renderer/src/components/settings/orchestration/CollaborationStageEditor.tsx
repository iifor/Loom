import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Trash2 } from 'lucide-react'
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
  expanded,
  onToggleExpanded,
  onChange,
  onMove,
  onRemove
}: {
  stage: CollaborationStage
  index: number
  count: number
  /** The other stages, as send-back targets. */
  others: readonly CollaborationStage[]
  expanded: boolean
  onToggleExpanded: () => void
  onChange: (stage: CollaborationStage) => void
  onMove: (by: -1 | 1) => void
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const catalog = getAgentCatalog()
  const set = (patch: Partial<CollaborationStage>) => onChange({ ...stage, ...patch })
  const agentLabel =
    stage.agent === COLLABORATION_COORDINATOR_AGENT
      ? t('orchestration.collab.coordinatorAgent', 'Coordinator')
      : (catalog.find((entry) => entry.id === stage.agent)?.label ?? stage.agent)

  return (
    <div className="rounded-lg border border-border bg-card">
      <div className="flex items-center gap-2 px-3 py-2.5">
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-sm"
          onClick={onToggleExpanded}
          aria-expanded={expanded}
          aria-label={stage.name || t('orchestration.flow.stageName', 'Stage name')}
          className="size-6 shrink-0"
        >
          {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </Button>
        <span className="flex size-5 flex-none items-center justify-center rounded-full bg-muted text-2xs font-semibold text-muted-foreground">
          {index + 1}
        </span>
        {expanded ? (
          <Input
            value={stage.name}
            onChange={(event) => set({ name: event.target.value })}
            aria-label={t('orchestration.flow.stageName', 'Stage name')}
            className="h-7.5 flex-1"
          />
        ) : (
          <button
            type="button"
            onClick={onToggleExpanded}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <span className="truncate text-sm font-medium text-foreground">
              {stage.name.trim() || t('orchestration.flow.stageName', 'Stage name')}
            </span>
            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
              {agentLabel}
            </span>
          </button>
        )}
        <div className="flex shrink-0 items-center gap-0.5">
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
      </div>

      {expanded ? (
        <div className="flex flex-col gap-3 border-t border-border/60 px-3.5 py-3">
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
                  {catalog.map((agent) => (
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
              className="resize-y"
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
          <div className="grid grid-cols-[1fr_5.5rem] gap-3">
            <Field label={t('orchestration.flow.sendBackTo', 'When it finds problems, send back')}>
              <Select
                value={stage.sendBackTo ?? NO_SEND_BACK}
                onValueChange={(value) =>
                  set({ sendBackTo: value === NO_SEND_BACK ? null : value })
                }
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
                  set({
                    maxSendBacks: Math.min(9, Math.max(1, Number(event.target.value) || 1))
                  })
                }
                className="h-8 w-full"
              />
            </Field>
          </div>
        </div>
      ) : null}
    </div>
  )
}
