import React from 'react'
import { RotateCcw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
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
import {
  COLLABORATION_CAPABILITIES,
  resolveCapabilityAgent,
  type CollaborationCapability,
  type CollaborationCapabilityOverrides
} from '../../../../../shared/orchestration/collaboration-capability-routing'

const AUTO_VALUE = '__auto__'
const FALLBACK_ROUTING_AGENTS = ['claude', 'codex', 'gemini', 'antigravity'] as const

export function CollaborationCapabilityRoutingSettings({
  overrides,
  onChange
}: {
  overrides: CollaborationCapabilityOverrides | undefined
  onChange: (next: CollaborationCapabilityOverrides | undefined) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { available: detectedAgents } = useCollaborationFlows(null)
  const routingAgents = React.useMemo(() => {
    const base = detectedAgents.length > 0 ? detectedAgents : FALLBACK_ROUTING_AGENTS
    const saved = Object.values(overrides ?? {}).filter(
      (agent): agent is string => typeof agent === 'string' && agent.trim() !== ''
    )
    return Array.from(new Set([...base, ...saved]))
  }, [detectedAgents, overrides])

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

  const hasOverrides = Boolean(overrides && Object.keys(overrides).length > 0)

  const handleSelect = (capability: CollaborationCapability, value: string): void => {
    const next: CollaborationCapabilityOverrides = { ...overrides }
    if (value === AUTO_VALUE) {
      delete next[capability]
    } else {
      next[capability] = value
    }
    onChange(Object.keys(next).length > 0 ? next : undefined)
  }

  return (
    <SettingsGroup
      title={t('orchestration.routing.title', 'Capability model routing')}
      description={t(
        'orchestration.routing.description',
        'Assign preferred providers by task capability. Auto picks the best enabled provider and avoids using the same provider for implementation and verification.'
      )}
      action={
        hasOverrides ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(undefined)}>
            <RotateCcw className="size-3.5" aria-hidden />
            {t('orchestration.routing.reset', 'Reset to auto')}
          </Button>
        ) : undefined
      }
    >
      <ul className="divide-y divide-border">
        {COLLABORATION_CAPABILITIES.map((capability) => {
          const selected = overrides?.[capability] ?? AUTO_VALUE
          const defaultAgent = resolveCapabilityAgent(capability, routingAgents).agent
          const autoLabel = defaultAgent
            ? t('orchestration.routing.autoWithDefault', 'Auto ({{agent}})', {
                agent: stageAgentLabel(defaultAgent)
              })
            : t('orchestration.routing.auto', 'Auto')
          return (
            <li key={capability} className="flex items-center justify-between gap-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-foreground">{meta[capability].label}</div>
                <div className="text-xs text-muted-foreground">{meta[capability].hint}</div>
              </div>
              <Select value={selected} onValueChange={(val) => handleSelect(capability, val)}>
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO_VALUE}>{autoLabel}</SelectItem>
                  {routingAgents.map((agent) => (
                    <SelectItem key={agent} value={agent}>
                      {stageAgentLabel(agent)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </li>
          )
        })}
      </ul>
    </SettingsGroup>
  )
}
