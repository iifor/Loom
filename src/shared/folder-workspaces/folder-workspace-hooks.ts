import type { LoomHooks } from '../workspace-setup/loom-yaml-hook-types'
import type { Repo } from '../repository/repo-types'
import { isFolderRepo } from '../repository/repo-kind'

/** Folder workspaces share one directory, so loom.yaml default tabs would start again for every one. */
export function scopeHooksToRepoKind(
  repo: Pick<Repo, 'kind'>,
  hooks: LoomHooks | null
): LoomHooks | null {
  if (!hooks || !isFolderRepo(repo) || !hooks.defaultTabs) {
    return hooks
  }
  return { ...hooks, defaultTabs: undefined }
}
