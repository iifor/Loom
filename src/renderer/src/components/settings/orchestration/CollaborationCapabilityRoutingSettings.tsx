import React from 'react'
import { Plus, RotateCcw } from 'lucide-react'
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
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { stageAgentLabel } from '@/lib/orchestration/collaboration-flows'
import { useCollaborationFlows } from '@/lib/orchestration/use-collaboration-flows'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  COLLABORATION_CAPABILITIES,
  resolveCapabilityAgent,
  type CollaborationCapability,
  type CollaborationCapabilityOverrides,
  type CustomCollaborationCapability
} from '../../../../../shared/orchestration/collaboration-capability-routing'
import {
  AUTO_AGENT_VALUE,
  CollaborationCapabilityRoutingRow,
  DEFAULT_MODEL_VALUE,
  modelsForAgent
} from './CollaborationCapabilityRoutingRow'

const FALLBACK_ROUTING_AGENTS = ['claude', 'codex', 'gemini', 'antigravity'] as const

export function CollaborationCapabilityRoutingSettings({
  overrides,
  customCapabilities,
  onChange
}: {
  overrides: CollaborationCapabilityOverrides | undefined
  customCapabilities: readonly CustomCollaborationCapability[] | undefined
  onChange: (next: {
    capabilityRouting: CollaborationCapabilityOverrides | undefined
    customCapabilities: CustomCollaborationCapability[] | undefined
  }) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { available: detectedAgents } = useCollaborationFlows(null)
  const [adding, setAdding] = React.useState(false)
  const [draftLabel, setDraftLabel] = React.useState('')
  const [draftDescription, setDraftDescription] = React.useState('')
  const [draftAgent, setDraftAgent] = React.useState<string>(AUTO_AGENT_VALUE)
  const [draftModel, setDraftModel] = React.useState<string>(DEFAULT_MODEL_VALUE)

  const routingAgents = React.useMemo(() => {
    const base = detectedAgents.length > 0 ? detectedAgents : FALLBACK_ROUTING_AGENTS
    const saved = [
      ...Object.values(overrides ?? {}).map((target) => target?.agent),
      ...(customCapabilities ?? []).map((item) => item.agent)
    ].filter((agent): agent is string => typeof agent === 'string' && agent.trim() !== '')
    return Array.from(new Set([...base, ...saved]))
  }, [customCapabilities, detectedAgents, overrides])

  const meta: Record<CollaborationCapability, { label: string; hint: string }> = {
    coordinator: {
      label: t('orchestration.routing.coordinator', 'Coordinator'),
      hint: t(
        'orchestration.routing.coordinatorHint',
        'Plans the Task DAG, talks to you, and summarizes results'
      )
    },
    modeling: {
      label: t('orchestration.routing.modeling', 'Architecture & Modeling'),
      hint: t(
        'orchestration.routing.modelingHint',
        'Domain models, state machines, and shared TypeScript contracts'
      )
    },
    backend: {
      label: t('orchestration.routing.backend', 'Backend & APIs'),
      hint: t(
        'orchestration.routing.backendHint',
        'Server logic, persistence, IPC/RPC, and backend tests'
      )
    },
    ui: {
      label: t('orchestration.routing.ui', 'Frontend UI & UX'),
      hint: t('orchestration.routing.uiHint', 'Components, layout, styling, and interactive polish')
    },
    general: {
      label: t('orchestration.routing.general', 'Research & General'),
      hint: t('orchestration.routing.generalHint', 'Codebase exploration, docs, and routine edits')
    },
    verify: {
      label: t('orchestration.routing.verify', 'Independent Verifier'),
      hint: t(
        'orchestration.routing.verifyHint',
        'Cross-model diff review and test verification before acceptance'
      )
    }
  }

  const customs = customCapabilities ?? []
  const hasOverrides = Boolean(overrides && Object.keys(overrides).length > 0)
  const defaultModelLabel = t('orchestration.routing.defaultModel', 'Default model')

  const updateBuiltInAgent = (capability: CollaborationCapability, value: string): void => {
    const next: CollaborationCapabilityOverrides = { ...overrides }
    if (value === AUTO_AGENT_VALUE) {
      delete next[capability]
    } else {
      next[capability] = { agent: value }
    }
    onChange({
      capabilityRouting: Object.keys(next).length > 0 ? next : undefined,
      customCapabilities: customs.length > 0 ? [...customs] : undefined
    })
  }

  const updateBuiltInModel = (
    capability: CollaborationCapability,
    effectiveAgent: string | null,
    value: string
  ): void => {
    if (!effectiveAgent) {
      return
    }
    const next: CollaborationCapabilityOverrides = { ...overrides }
    if (value === DEFAULT_MODEL_VALUE) {
      if (next[capability]?.agent) {
        next[capability] = { agent: next[capability].agent }
      }
    } else {
      next[capability] = { agent: next[capability]?.agent ?? effectiveAgent, model: value }
    }
    onChange({
      capabilityRouting: Object.keys(next).length > 0 ? next : undefined,
      customCapabilities: customs.length > 0 ? [...customs] : undefined
    })
  }

  const updateCustom = (
    id: string,
    patch: Partial<Pick<CustomCollaborationCapability, 'agent' | 'model'>>
  ): void => {
    const nextCustoms = customs.map((item) => (item.id === id ? { ...item, ...patch } : item))
    onChange({
      capabilityRouting: overrides,
      customCapabilities: nextCustoms.length > 0 ? nextCustoms : undefined
    })
  }

  const removeCustom = (id: string): void => {
    const nextCustoms = customs.filter((item) => item.id !== id)
    onChange({
      capabilityRouting: overrides,
      customCapabilities: nextCustoms.length > 0 ? nextCustoms : undefined
    })
  }

  const handleAddCustom = (event: React.FormEvent): void => {
    event.preventDefault()
    const label = draftLabel.trim()
    if (!label) {
      return
    }
    const agent = draftAgent === AUTO_AGENT_VALUE ? undefined : draftAgent
    const model = agent && draftModel !== DEFAULT_MODEL_VALUE ? draftModel : undefined
    onChange({
      capabilityRouting: overrides,
      customCapabilities: [
        ...customs,
        {
          id: `cap-${createNonSecureContextUuid().slice(0, 8)}`,
          label,
          description: draftDescription.trim(),
          ...(agent ? { agent } : {}),
          ...(model ? { model } : {})
        }
      ]
    })
    setDraftLabel('')
    setDraftDescription('')
    setDraftAgent(AUTO_AGENT_VALUE)
    setDraftModel(DEFAULT_MODEL_VALUE)
    setAdding(false)
  }

  const draftEffectiveAgent =
    draftAgent === AUTO_AGENT_VALUE
      ? resolveCapabilityAgent('general', routingAgents).agent
      : draftAgent
  const draftModels = modelsForAgent(draftEffectiveAgent)

  return (
    <SettingsGroup
      title={t('orchestration.routing.title', 'Capability model routing')}
      description={t(
        'orchestration.routing.description',
        'Assign preferred providers by task capability. Auto picks the best enabled provider and avoids using the same provider for implementation and verification.'
      )}
      action={
        <div className="flex items-center gap-1.5">
          {hasOverrides ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                onChange({
                  capabilityRouting: undefined,
                  customCapabilities: customs.length > 0 ? [...customs] : undefined
                })
              }
            >
              <RotateCcw className="size-3.5" aria-hidden />
              {t('orchestration.routing.reset', 'Reset to auto')}
            </Button>
          ) : null}
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding((v) => !v)}>
            <Plus className="size-3.5" aria-hidden />
            {t('orchestration.routing.addCapability', 'Add capability')}
          </Button>
        </div>
      }
    >
      {adding ? (
        <form
          onSubmit={handleAddCustom}
          className="mb-3 space-y-2 rounded-md border border-border bg-muted/30 p-3"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              density="compact"
              value={draftLabel}
              onChange={(event) => setDraftLabel(event.target.value)}
              placeholder={t(
                'orchestration.routing.customLabelPlaceholder',
                'Capability name (e.g. Image & visual assets)'
              )}
            />
            <Input
              density="compact"
              value={draftDescription}
              onChange={(event) => setDraftDescription(event.target.value)}
              placeholder={t(
                'orchestration.routing.customDescriptionPlaceholder',
                'When to use it (e.g. Posters, icons, video/audio tasks)'
              )}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={draftAgent}
                onValueChange={(val) => {
                  setDraftAgent(val)
                  setDraftModel(DEFAULT_MODEL_VALUE)
                }}
              >
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO_AGENT_VALUE}>
                    {t('orchestration.routing.auto', 'Auto')}
                  </SelectItem>
                  {routingAgents.map((agent) => (
                    <SelectItem key={agent} value={agent}>
                      {stageAgentLabel(agent)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {draftModels.length > 0 ? (
                <Select value={draftModel} onValueChange={setDraftModel}>
                  <SelectTrigger className="w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_MODEL_VALUE}>{defaultModelLabel}</SelectItem>
                    {draftModels.map((model) => (
                      <SelectItem key={model.id} value={model.id}>
                        {model.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
            </div>
            <div className="flex items-center gap-1.5">
              <Button type="button" variant="ghost" size="xs" onClick={() => setAdding(false)}>
                {t('auto.components.worktree.creation.WorktreeCreationPanel.532aea14ce', 'Cancel')}
              </Button>
              <Button type="submit" size="xs" disabled={!draftLabel.trim()}>
                {t('orchestration.routing.confirmAdd', 'Add')}
              </Button>
            </div>
          </div>
        </form>
      ) : null}
      <ul className="divide-y divide-border">
        {COLLABORATION_CAPABILITIES.map((capability) => {
          const override = overrides?.[capability]
          const defaultAgent = resolveCapabilityAgent(capability, routingAgents).agent
          return (
            <CollaborationCapabilityRoutingRow
              key={capability}
              label={meta[capability].label}
              description={meta[capability].hint}
              selectedAgent={override?.agent ?? AUTO_AGENT_VALUE}
              defaultAgent={defaultAgent}
              selectedModel={override?.model}
              routingAgents={routingAgents}
              onAgentChange={(val) => updateBuiltInAgent(capability, val)}
              onModelChange={(val) =>
                updateBuiltInModel(capability, override?.agent ?? defaultAgent, val)
              }
            />
          )
        })}
        {customs.map((item) => {
          const defaultAgent = resolveCapabilityAgent('general', routingAgents).agent
          return (
            <CollaborationCapabilityRoutingRow
              key={item.id}
              label={item.label}
              description={item.description}
              isCustom
              selectedAgent={item.agent ?? AUTO_AGENT_VALUE}
              defaultAgent={defaultAgent}
              selectedModel={item.model}
              routingAgents={routingAgents}
              onAgentChange={(val) =>
                updateCustom(item.id, {
                  agent: val === AUTO_AGENT_VALUE ? undefined : val,
                  model: undefined
                })
              }
              onModelChange={(val) =>
                updateCustom(item.id, {
                  agent: item.agent ?? defaultAgent ?? undefined,
                  model: val === DEFAULT_MODEL_VALUE ? undefined : val
                })
              }
              onRemove={() => removeCustom(item.id)}
            />
          )
        })}
      </ul>
    </SettingsGroup>
  )
}
