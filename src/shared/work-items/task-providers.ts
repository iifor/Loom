export type TaskProvider = 'github' | 'gitlab' | 'linear' | 'jira'

export const TASK_PROVIDERS = ['github', 'gitlab', 'linear'] as const
export type ActiveTaskProvider = (typeof TASK_PROVIDERS)[number]
const ACTIVE_TASK_PROVIDERS = new Set<unknown>(TASK_PROVIDERS)

function isActiveTaskProvider(value: unknown): value is ActiveTaskProvider {
  return ACTIVE_TASK_PROVIDERS.has(value)
}

export function isTaskProvider(value: unknown): value is TaskProvider {
  return value === 'jira' || isActiveTaskProvider(value)
}

export function normalizeTaskProviderSettings(value: {
  visibleTaskProviders: unknown
  defaultTaskSource: unknown
}): { visibleTaskProviders: TaskProvider[]; defaultTaskSource: TaskProvider } {
  const visibleTaskProviders = normalizeVisibleTaskProviders(value.visibleTaskProviders)

  const defaultTaskSource =
    value.defaultTaskSource === 'jira'
      ? 'github'
      : isActiveTaskProvider(value.defaultTaskSource)
        ? value.defaultTaskSource
        : resolveVisibleTaskProvider('github', visibleTaskProviders)

  if (visibleTaskProviders.includes(defaultTaskSource)) {
    return { visibleTaskProviders, defaultTaskSource }
  }

  // Repair older/drifted profiles whose saved default disappeared from the visible list.
  return {
    defaultTaskSource,
    visibleTaskProviders: TASK_PROVIDERS.filter(
      (provider) => provider === defaultTaskSource || visibleTaskProviders.includes(provider)
    )
  }
}

export function normalizeVisibleTaskProviders(value: unknown): TaskProvider[] {
  if (!Array.isArray(value)) {
    return [...TASK_PROVIDERS]
  }

  const normalized: TaskProvider[] = []
  for (const provider of value) {
    if (!isActiveTaskProvider(provider)) {
      continue
    }
    if (!normalized.includes(provider)) {
      normalized.push(provider)
    }
  }

  // Keep a selectable source after hydration or manual settings edits.
  return normalized.length > 0 ? normalized : [...TASK_PROVIDERS]
}

export type TaskProviderAvailability = {
  gitlabInstalled: boolean
  linearConnected: boolean
}

export function filterAvailableTaskProviders(
  visibleProviders: readonly TaskProvider[],
  availability: TaskProviderAvailability
): TaskProvider[] {
  const available = visibleProviders.filter((provider) =>
    isTaskProviderAvailable(provider, availability)
  )

  return available.length > 0 ? available : ['github']
}

export function restoreAvailableDefaultTaskProvider(
  visibleProviders: readonly TaskProvider[],
  availability: TaskProviderAvailability,
  preferredProvider: unknown
): TaskProvider[] {
  const available = filterAvailableTaskProviders(visibleProviders, availability)

  // Retain access to a saved default even when other providers become available.
  if (
    isActiveTaskProvider(preferredProvider) &&
    isTaskProviderAvailable(preferredProvider, availability) &&
    !available.includes(preferredProvider)
  ) {
    return TASK_PROVIDERS.filter(
      (provider) => provider === preferredProvider || available.includes(provider)
    )
  }

  return available
}

function isTaskProviderAvailable(
  provider: TaskProvider,
  availability: TaskProviderAvailability
): boolean {
  if (provider === 'github') {
    return true
  }
  if (provider === 'gitlab') {
    return availability.gitlabInstalled
  }
  return provider === 'linear' && availability.linearConnected
}

export function resolveVisibleTaskProvider(
  preferred: TaskProvider | null | undefined,
  visibleProviders: readonly TaskProvider[]
): TaskProvider {
  if (isActiveTaskProvider(preferred) && visibleProviders.includes(preferred)) {
    return preferred
  }
  return visibleProviders.find(isActiveTaskProvider) ?? 'github'
}
