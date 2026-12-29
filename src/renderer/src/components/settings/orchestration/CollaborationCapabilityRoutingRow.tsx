import React from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { stageAgentLabel } from '@/lib/orchestration/collaboration-flows'
import { getAgentSessionOptionLaunchCatalog } from '../../../../../shared/agent-session/options/agent-session-option-catalog'
import type { AgentType } from '../../../../../shared/agent-status/contracts/agent-status-types'

export const AUTO_AGENT_VALUE = '__auto__'
export const DEFAULT_MODEL_VALUE = '__default_model__'

export type ModelChoice = { id: string; label: string }

export function modelsForAgent(
  agent: string | null | undefined,
  savedModel?: string
): ModelChoice[] {
  if (!agent) {
    return savedModel ? [{ id: savedModel, label: savedModel }] : []
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: catalog lookup returns null for unknown agent ids.
  const catalog = getAgentSessionOptionLaunchCatalog(agent as AgentType)
  const list: ModelChoice[] = []
  const seen = new Set<string>()
  for (const model of catalog?.models ?? []) {
    if (!seen.has(model.id)) {
      seen.add(model.id)
      list.push({ id: model.id, label: model.label })
    }
  }
  if (savedModel && !seen.has(savedModel)) {
    list.unshift({ id: savedModel, label: savedModel })
  }
  return list
}

export function CollaborationCapabilityRoutingRow({
  label,
  description,
  isCustom = false,
  selectedAgent,
  defaultAgent,
  selectedModel,
  routingAgents,
  onAgentChange,
  onModelChange,
  onRemove
}: {
  label: string
  description: string
  isCustom?: boolean
  selectedAgent: string
  defaultAgent: string | null
  selectedModel: string | undefined
  routingAgents: readonly string[]
  onAgentChange: (value: string) => void
  onModelChange: (value: string) => void
  onRemove?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const effectiveAgent = selectedAgent === AUTO_AGENT_VALUE ? defaultAgent : selectedAgent
  const modelChoices = modelsForAgent(effectiveAgent, selectedModel)
  const defaultModelLabel = t('orchestration.routing.defaultModel', 'Default model')
  const autoLabel = defaultAgent
    ? t('orchestration.routing.autoWithDefault', 'Auto ({{agent}})', {
        agent: stageAgentLabel(defaultAgent)
      })
    : t('orchestration.routing.auto', 'Auto')

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-2.5">
      <div className="min-w-44 flex-1">
        <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <span>{label}</span>
          {isCustom ? (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
              {t('orchestration.routing.customBadge', 'Custom')}
            </span>
          ) : null}
        </div>
        {description ? <div className="text-xs text-muted-foreground">{description}</div> : null}
      </div>
      <div className="flex items-center gap-2">
        <Select value={selectedAgent} onValueChange={onAgentChange}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTO_AGENT_VALUE}>{autoLabel}</SelectItem>
            {routingAgents.map((agent) => (
              <SelectItem key={agent} value={agent}>
                {stageAgentLabel(agent)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {modelChoices.length > 0 ? (
          <Select value={selectedModel ?? DEFAULT_MODEL_VALUE} onValueChange={onModelChange}>
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_MODEL_VALUE}>{defaultModelLabel}</SelectItem>
              {modelChoices.map((model) => (
                <SelectItem key={model.id} value={model.id}>
                  {model.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            density="compact"
            variant="code"
            className="w-44"
            defaultValue={selectedModel ?? ''}
            key={`${effectiveAgent ?? 'none'}:${selectedModel ?? ''}`}
            placeholder={defaultModelLabel}
            onBlur={(event) => {
              const trimmed = event.target.value.trim()
              onModelChange(trimmed || DEFAULT_MODEL_VALUE)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur()
              }
            }}
          />
        )}
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('orchestration.routing.deleteCapability', 'Remove capability')}
            onClick={onRemove}
          >
            <Trash2 className="size-3.5" aria-hidden />
          </Button>
        ) : null}
      </div>
    </li>
  )
}
