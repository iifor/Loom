/** Global setting controlling whether Loom invokes the GitHub CLI (`gh`). */
export type GitHubCliSettings = {
  /** When false, Loom skips all `gh` CLI calls, preflight probes, and background GitHub polling. Absent means true. */
  githubCliEnabled?: boolean
}

export const GH_CLI_DISABLED_ERROR_CODE = 'gh_cli_disabled' as const

export function isGitHubCliEnabledSetting(value: unknown): boolean {
  return value !== false
}

let processGitHubCliEnabled = true
type GitHubCliEnabledListener = (enabled: boolean) => void
const listeners = new Set<GitHubCliEnabledListener>()

export function getGitHubCliEnabled(): boolean {
  return processGitHubCliEnabled
}

export function setGitHubCliEnabled(value: unknown): void {
  const next = isGitHubCliEnabledSetting(value)
  if (next === processGitHubCliEnabled) {
    return
  }
  processGitHubCliEnabled = next
  for (const listener of Array.from(listeners)) {
    listener(next)
  }
}

export function onGitHubCliEnabledChanged(listener: GitHubCliEnabledListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function createGhCliDisabledError(): Error & {
  code: typeof GH_CLI_DISABLED_ERROR_CODE
  stderr: string
} {
  const message = 'GitHub CLI integration is disabled in Settings.'
  return Object.assign(new Error(message), {
    code: GH_CLI_DISABLED_ERROR_CODE,
    stderr: message
  })
}

export function isGhCliDisabledError(error: unknown): boolean {
  return (
    Boolean(error) &&
    typeof error === 'object' &&
    'code' in (error as Record<string, unknown>) &&
    (error as { code?: unknown }).code === GH_CLI_DISABLED_ERROR_CODE
  )
}
