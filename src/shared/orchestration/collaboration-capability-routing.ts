export const COLLABORATION_CAPABILITIES = [
  'coordinator',
  'modeling',
  'backend',
  'ui',
  'general',
  'verify'
] as const

export type CollaborationCapability = (typeof COLLABORATION_CAPABILITIES)[number]

export type CollaborationCapabilityRoute = {
  capability: CollaborationCapability
  agent: string | null
  fallbackUsed: boolean
}

export type CollaborationCapabilityOverrides = Partial<Record<CollaborationCapability, string>>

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
    const raw = source[capability]
    if (typeof raw === 'string' && raw.trim()) {
      out[capability] = raw.trim()
      count++
    }
  }
  return count > 0 ? out : undefined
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
  preferredOverride?: string | null
): CollaborationCapabilityRoute {
  const normalizedAvailable = new Map<string, string>()
  for (const agent of availableAgents) {
    const key = normalizeAgentId(agent)
    if (key && !normalizedAvailable.has(key)) {
      normalizedAvailable.set(key, agent)
    }
  }
  if (preferredOverride) {
    const matched = normalizedAvailable.get(normalizeAgentId(preferredOverride))
    if (matched) {
      return { capability, agent: matched, fallbackUsed: false }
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

export function formatCapabilityRoutingPromptSection(
  availableAgents: readonly string[],
  labelFor: (agent: string) => string,
  overrides?: CollaborationCapabilityOverrides
): string {
  if (availableAgents.length === 0) {
    return ''
  }
  const modeling = resolveCapabilityAgent('modeling', availableAgents, overrides?.modeling).agent
  const backend = resolveCapabilityAgent('backend', availableAgents, overrides?.backend).agent
  const ui = resolveCapabilityAgent('ui', availableAgents, overrides?.ui).agent
  const general = resolveCapabilityAgent('general', availableAgents, overrides?.general).agent
  const verifier = overrides?.verify
    ? resolveCapabilityAgent('verify', availableAgents, overrides.verify).agent
    : resolveCrossModelVerifier(
        [modeling, backend, ui].filter((x): x is string => x !== null),
        availableAgents
      )
  const lines = [
    'Capability-based model routing (pick the best available agent per task):',
    modeling ? `- Architecture / domain modeling: ${labelFor(modeling)} (${modeling})` : null,
    backend ? `- Backend logic / APIs: ${labelFor(backend)} (${backend})` : null,
    ui ? `- Frontend UI / styling / interaction polish: ${labelFor(ui)} (${ui})` : null,
    general ? `- Research / general tasks / docs: ${labelFor(general)} (${general})` : null,
    verifier
      ? `- Independent cross-model verifier (avoid same provider as implementer when possible): ${labelFor(verifier)} (${verifier})`
      : null
  ].filter((line): line is string => line !== null)
  return lines.join('\n')
}
