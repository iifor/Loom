export const COLLABORATION_CAPABILITIES = [
  'coordinator',
  'modeling',
  'backend',
  'ui',
  'general',
  'verify'
] as const

export type CollaborationCapability = (typeof COLLABORATION_CAPABILITIES)[number]

export type CollaborationCapabilityTarget = {
  agent: string
  /** Optional specific model id under that agent; omitted means the agent's default model. */
  model?: string
}

export type CollaborationCapabilityRoute = {
  capability: CollaborationCapability
  agent: string | null
  model?: string
  fallbackUsed: boolean
}

export type CollaborationCapabilityOverrides = Partial<
  Record<CollaborationCapability, CollaborationCapabilityTarget>
>

export type CustomCollaborationCapability = {
  id: string
  label: string
  description: string
  agent?: string
  model?: string
}

function normalizeTarget(value: unknown): CollaborationCapabilityTarget | undefined {
  if (typeof value === 'string' && value.trim()) {
    return { agent: value.trim() }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  const record: Record<string, unknown> = { ...value }
  const agent = typeof record.agent === 'string' ? record.agent.trim() : ''
  if (!agent) {
    return undefined
  }
  const model =
    typeof record.model === 'string' && record.model.trim() ? record.model.trim() : undefined
  return model ? { agent, model } : { agent }
}

export function normalizeCollaborationCapabilityOverrides(
  value: unknown
): CollaborationCapabilityOverrides | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  const source: Record<string, unknown> = { ...value }
  const out: CollaborationCapabilityOverrides = {}
  let count = 0
  for (const capability of COLLABORATION_CAPABILITIES) {
    const target = normalizeTarget(source[capability])
    if (target) {
      out[capability] = target
      count++
    }
  }
  return count > 0 ? out : undefined
}

export function normalizeCustomCollaborationCapabilities(
  value: unknown
): CustomCollaborationCapability[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  const seen = new Set<string>()
  const out: CustomCollaborationCapability[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue
    }
    const record: Record<string, unknown> = { ...item }
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const label = typeof record.label === 'string' ? record.label.trim() : ''
    if (!id || !label || seen.has(id)) {
      continue
    }
    seen.add(id)
    const description = typeof record.description === 'string' ? record.description.trim() : ''
    const agent =
      typeof record.agent === 'string' && record.agent.trim() ? record.agent.trim() : undefined
    const model =
      agent && typeof record.model === 'string' && record.model.trim()
        ? record.model.trim()
        : undefined
    out.push({
      id,
      label,
      description,
      ...(agent ? { agent } : {}),
      ...(model ? { model } : {})
    })
  }
  return out.length > 0 ? out : undefined
}

const DEFAULT_PREFERENCES: Record<CollaborationCapability, readonly string[]> = {
  coordinator: ['gemini', 'antigravity', 'claude', 'codex'],
  modeling: ['codex', 'claude', 'gemini', 'antigravity'],
  backend: ['codex', 'claude', 'gemini', 'antigravity'],
  ui: ['claude', 'gemini', 'antigravity', 'codex'],
  general: ['gemini', 'antigravity', 'claude', 'codex'],
  verify: ['gemini', 'antigravity', 'codex', 'claude']
}

function normalizeAgentId(agent: string): string {
  return agent.trim().toLowerCase()
}

export function resolveCapabilityAgent(
  capability: CollaborationCapability,
  availableAgents: readonly string[],
  preferredOverride?: CollaborationCapabilityTarget | string | null
): CollaborationCapabilityRoute {
  const normalizedAvailable = new Map<string, string>()
  for (const agent of availableAgents) {
    const key = normalizeAgentId(agent)
    if (key && !normalizedAvailable.has(key)) {
      normalizedAvailable.set(key, agent)
    }
  }
  const override =
    typeof preferredOverride === 'string'
      ? { agent: preferredOverride }
      : (preferredOverride ?? undefined)
  if (override?.agent) {
    const matched = normalizedAvailable.get(normalizeAgentId(override.agent))
    if (matched) {
      return {
        capability,
        agent: matched,
        ...(override.model ? { model: override.model } : {}),
        fallbackUsed: false
      }
    }
  }
  const prefs = DEFAULT_PREFERENCES[capability]
  for (let i = 0; i < prefs.length; i++) {
    const matched = normalizedAvailable.get(prefs[i]!)
    if (matched) {
      return { capability, agent: matched, fallbackUsed: i > 0 }
    }
  }
  const first = availableAgents[0] ?? null
  return { capability, agent: first, fallbackUsed: first !== null }
}

/** Pick a verifier from a different provider than the implementers whenever another is available. */
export function resolveCrossModelVerifier(
  implementerAgents: readonly string[],
  availableAgents: readonly string[]
): string | null {
  const used = new Set(implementerAgents.map(normalizeAgentId))
  const distinct = availableAgents.filter((agent) => !used.has(normalizeAgentId(agent)))
  if (distinct.length > 0) {
    return resolveCapabilityAgent('verify', distinct).agent
  }
  return resolveCapabilityAgent('verify', availableAgents).agent
}

function formatRouteTarget(
  agent: string | null,
  model: string | undefined,
  labelFor: (agent: string) => string
): string | null {
  if (!agent) {
    return null
  }
  return model ? `${labelFor(agent)} (${agent}, model: ${model})` : `${labelFor(agent)} (${agent})`
}

export function formatCapabilityRoutingPromptSection(
  availableAgents: readonly string[],
  labelFor: (agent: string) => string,
  overrides?: CollaborationCapabilityOverrides,
  customCapabilities?: readonly CustomCollaborationCapability[]
): string {
  if (availableAgents.length === 0) {
    return ''
  }
  const modeling = resolveCapabilityAgent('modeling', availableAgents, overrides?.modeling)
  const backend = resolveCapabilityAgent('backend', availableAgents, overrides?.backend)
  const ui = resolveCapabilityAgent('ui', availableAgents, overrides?.ui)
  const general = resolveCapabilityAgent('general', availableAgents, overrides?.general)
  const verifier = overrides?.verify
    ? resolveCapabilityAgent('verify', availableAgents, overrides.verify)
    : {
        agent: resolveCrossModelVerifier(
          [modeling.agent, backend.agent, ui.agent].filter((x): x is string => x !== null),
          availableAgents
        ),
        model: undefined
      }

  const modelingText = formatRouteTarget(modeling.agent, modeling.model, labelFor)
  const backendText = formatRouteTarget(backend.agent, backend.model, labelFor)
  const uiText = formatRouteTarget(ui.agent, ui.model, labelFor)
  const generalText = formatRouteTarget(general.agent, general.model, labelFor)
  const verifierText = formatRouteTarget(verifier.agent, verifier.model, labelFor)

  const lines: string[] = [
    'Capability-based model routing (pick the best available agent and model per task):',
    ...(modelingText ? [`- Architecture / domain modeling: ${modelingText}`] : []),
    ...(backendText ? [`- Backend logic / APIs: ${backendText}`] : []),
    ...(uiText ? [`- Frontend UI / styling / interaction polish: ${uiText}`] : []),
    ...(generalText ? [`- Research / general tasks / docs: ${generalText}`] : []),
    ...(verifierText
      ? [
          `- Independent cross-model verifier (avoid same provider as implementer when possible): ${verifierText}`
        ]
      : [])
  ]

  for (const custom of customCapabilities ?? []) {
    const resolved = custom.agent
      ? resolveCapabilityAgent('general', availableAgents, {
          agent: custom.agent,
          model: custom.model
        })
      : general
    const targetText = formatRouteTarget(resolved.agent, resolved.model, labelFor)
    if (!targetText) {
      continue
    }
    const detail = custom.description ? ` (${custom.description})` : ''
    lines.push(`- ${custom.label}${detail}: ${targetText}`)
  }

  return lines.join('\n')
}
