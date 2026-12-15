import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import { getWorktreeOnHostFromState } from '@/store/workspaces/selection/worktree-on-host-selector'
import { toWorktreeRemovalTarget } from '../../../../../shared/worktree/removal/removal'
import { runWorktreeDeleteWithToast } from '@/components/sidebar/workspace-actions/deletion/run-worktree-delete-with-toast'
import type { ComposerModalData } from '@/components/new-workspace/composer/composer-modal-data'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'

export type AutoCreatedWorkspace = {
  worktreeId: string
  instanceId: string | undefined
  hostId: ExecutionHostId | undefined
  /** The composer data the hidden create ran with, to reopen it as the dialog. */
  reopen: ComposerModalData
}

let entries: ReadonlyMap<string, AutoCreatedWorkspace> = new Map()
const listeners = new Set<() => void>()

function commit(next: Map<string, AutoCreatedWorkspace>): void {
  entries = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Remembers a create the user never confirmed, so its workspace can offer Change settings and Undo. */
export function recordAutoCreatedWorkspace(worktreeId: string, reopen: ComposerModalData): void {
  const created = getWorktreeOnHostFromState(useAppStore.getState(), worktreeId, undefined)
  if (!created) {
    return
  }
  const next = new Map(entries)
  next.set(worktreeId, {
    worktreeId,
    instanceId: created.instanceId,
    hostId: created.hostId,
    reopen: { ...reopen, autoSubmit: false }
  })
  commit(next)
}

export function dismissAutoCreatedWorkspace(worktreeId: string): void {
  if (!entries.has(worktreeId)) {
    return
  }
  const next = new Map(entries)
  next.delete(worktreeId)
  commit(next)
}

export function useAutoCreatedWorkspace(worktreeId: string | null): AutoCreatedWorkspace | null {
  return useSyncExternalStore(subscribe, () =>
    worktreeId ? (entries.get(worktreeId) ?? null) : null
  )
}

/** Deletes the recorded workspace if it is still the one that was auto-created. */
export async function undoAutoCreatedWorkspace(worktreeId: string): Promise<boolean> {
  const entry = entries.get(worktreeId)
  if (!entry) {
    return false
  }
  const current = getWorktreeOnHostFromState(useAppStore.getState(), worktreeId, entry.hostId)
  // A same-id replacement is not the worktree that was auto-created.
  if (!current || current.instanceId !== entry.instanceId) {
    dismissAutoCreatedWorkspace(worktreeId)
    return false
  }
  // Not forced: git and the unsaved-file guard refuse to discard work done since creation.
  const removed = await runWorktreeDeleteWithToast(
    toWorktreeRemovalTarget(current),
    current.displayName
  )
  if (removed) {
    dismissAutoCreatedWorkspace(worktreeId)
  }
  return removed
}

/** Opens the composer with the auto-create's choices; creating from it replaces that workspace. */
export function reopenAutoCreatedWorkspaceComposer(worktreeId: string): void {
  const entry = entries.get(worktreeId)
  if (!entry) {
    return
  }
  useAppStore
    .getState()
    .openModal('new-workspace-composer', { ...entry.reopen, replacesWorktreeId: worktreeId })
}
