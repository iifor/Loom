import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { SetupScriptImportCandidate } from '../../../../../shared/workspace-setup/setup-script-imports'
import type { Worktree } from '../../../../../shared/worktree/types'
import {
  ignoresSharedSetupScripts,
  type SetupScriptPromptInspection
} from '@/runtime/repo-hooks/setup-script-prompt'
import { findRepoForHost } from '@/store/repos/repo-host-identity'
import { toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'

export type SetupScriptPromptState = SetupScriptPromptInspection & {
  repoHostIdentity: string
}

/** The user's edit of a detected setup command, kept apart so re-inspection cannot overwrite it. */
export type SetupScriptDraftEdit = {
  repoHostIdentity: string
  draft: string
}

/** The package manager picked for a repo, kept by name so re-inspection cannot reset it. */
export type SetupScriptChoice = {
  repoHostIdentity: string
  choice: string
}

/** The candidate to show and save: the user's pick while it is still offered, else the first. */
export function getSelectedSetupCandidate(
  state: SetupScriptPromptState | null,
  selected: SetupScriptChoice | null
): SetupScriptImportCandidate | null {
  if (state?.status !== 'ok') {
    return null
  }
  const picked =
    selected?.repoHostIdentity === state.repoHostIdentity
      ? state.choices?.find((entry) => entry.choice === selected.choice)
      : undefined
  return picked ?? state.candidate
}

export type LastVisibleSetupScriptPrompt = {
  state: SetupScriptPromptState
}

export function findSetupScriptPromptRepo(input: {
  repos: readonly Repo[]
  activeRepoId: string | null
  activeWorktree: Pick<Worktree, 'hostId' | 'repoId' | 'runtimeOwnerEnvironmentId'> | null
  settings: Pick<GlobalSettings, 'activeRuntimeEnvironmentId'> | null
}): Repo | null {
  const { activeRepoId, activeWorktree, repos, settings } = input
  if (!activeRepoId) {
    return null
  }
  // Why: runtime-relayed SSH worktrees expose their transport host separately from the repo catalog owner.
  const runtimeOwnerEnvironmentId = activeWorktree?.runtimeOwnerEnvironmentId?.trim()
  const activeWorktreeHostId =
    activeWorktree?.repoId === activeRepoId
      ? runtimeOwnerEnvironmentId
        ? toRuntimeExecutionHostId(runtimeOwnerEnvironmentId)
        : activeWorktree.hostId
      : undefined
  return findRepoForHost(repos, activeRepoId, {
    settings,
    ...(activeWorktreeHostId ? { hostId: activeWorktreeHostId } : {})
  })
}

export function markSetupScriptPromptSaved(
  current: SetupScriptPromptState | null,
  savedRepoHostIdentity: string
): SetupScriptPromptState | null {
  return current?.repoHostIdentity === savedRepoHostIdentity && current.status === 'ok'
    ? { ...current, hasEffectiveSetup: true }
    : current
}

export function getRenderedSetupScriptPromptState(input: {
  promptState: SetupScriptPromptState | null
  activeRepoId: string
  activeRepoHostIdentity: string
  lastVisiblePrompt: LastVisibleSetupScriptPrompt | null
}): SetupScriptPromptState | null {
  const { activeRepoHostIdentity, activeRepoId, lastVisiblePrompt, promptState } = input
  if (
    promptState?.repoId === activeRepoId &&
    promptState.repoHostIdentity === activeRepoHostIdentity
  ) {
    return promptState
  }
  return !promptState && lastVisiblePrompt?.state.repoHostIdentity === activeRepoHostIdentity
    ? lastVisiblePrompt.state
    : null
}

export function isSharedSetupIgnored(state: SetupScriptPromptState, repo: Repo): boolean {
  return state.status === 'ok' && state.candidate === null && ignoresSharedSetupScripts(repo)
}
