import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'

export const WORKTREE_NAME_KINDS = ['feat', 'fix', 'refactor', 'chore', 'docs'] as const
export type WorktreeNameKind = (typeof WORKTREE_NAME_KINDS)[number]

const KIND_PREFIX_PATTERN = /^(feat|fix|refactor|chore|docs)[-/]/i

function formatDateStamp(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}${month}${day}`
}

export function createProjectChatWorktreeName(
  kind: WorktreeNameKind = 'feat',
  now: Date = new Date()
): string {
  const fingerprint = createNonSecureContextUuid().replace(/-/g, '').slice(0, 8)
  return `${kind}-${formatDateStamp(now)}-${fingerprint}`
}

export function detectWorktreeNameKind(name: string): WorktreeNameKind | null {
  const match = KIND_PREFIX_PATTERN.exec(name.trim())
  const prefix = match?.[1]?.toLowerCase()
  return WORKTREE_NAME_KINDS.find((kind) => kind === prefix) ?? null
}

export function applyWorktreeNameKind(name: string, kind: WorktreeNameKind): string {
  const trimmed = name.trim()
  if (!trimmed) {
    return createProjectChatWorktreeName(kind)
  }
  if (KIND_PREFIX_PATTERN.test(trimmed)) {
    return trimmed.replace(KIND_PREFIX_PATTERN, `${kind}-`)
  }
  return `${kind}-${trimmed}`
}
