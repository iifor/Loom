import React from 'react'
import { CreateFromPicker } from '@/components/repo/CreateFromPicker'
import { useAppStore } from '@/store'
import { findIndexedRepoOwnerForHost } from '@/lib/workspace/ownership/repo-owner-index'
import { getRepoRowsBehindMap } from '@/store/repos/repository-catalog-index'
import { worktreeBelongsToHost } from '@/store/repos/repo-host-identity'
import { useRepoMap } from '@/store/repos/use-repository-catalog'
import { useWorktreesForRepo } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'

type ComposerBaseRefPickerProps = {
  repoId: string
  baseBranch: string | undefined
  onBaseBranchChange: (value: string | undefined) => void
  resetHint?: string | null
  chat?: { hostId: ExecutionHostId; focusComposer: () => void }
  readOnly?: boolean
}

/** Own store subscriptions only while the picker is shown, leaving the name section presentational. */
export function ComposerBaseRefPicker({
  repoId,
  baseBranch,
  onBaseBranchChange,
  resetHint,
  chat,
  readOnly = false
}: ComposerBaseRefPickerProps): React.JSX.Element | null {
  const t = useTranslate()
  const repoMap = useRepoMap()
  const hostId = chat?.hostId
  const repo = hostId
    ? findIndexedRepoOwnerForHost(getRepoRowsBehindMap(repoMap, repoId), repoId, hostId)
    : repoMap.get(repoId)
  const repoWorktrees = useWorktreesForRepo(repoId)
  const updateRepo = useAppStore((state) => state.updateRepo)
  if (chat && !repo) {
    return null
  }
  return (
    <div className="space-y-1">
      <CreateFromPicker
        // Why: branch search state is repo-scoped, so a project switch must drop it before the next paint.
        key={hostId ? JSON.stringify([hostId, repoId]) : repoId}
        repoId={repoId}
        repoMap={repoMap}
        worktrees={
          hostId ? repoWorktrees.filter((row) => worktreeBelongsToHost(row, hostId)) : repoWorktrees
        }
        chat={chat && repo ? { repo, focusComposer: chat.focusComposer } : undefined}
        value={baseBranch ?? ''}
        compact
        readOnly={readOnly}
        onValueChange={(nextBaseBranch) => onBaseBranchChange(nextBaseBranch || undefined)}
        onSetDefault={
          readOnly
            ? undefined
            : async (nextBaseBranch) => {
                const updated = await updateRepo(
                  repoId,
                  { worktreeBaseRef: nextBaseBranch },
                  repo ? { hostId: getRepoExecutionHostId(repo) } : undefined
                )
                if (!updated) {
                  toast.error(
                    t(
                      'auto.components.NewWorkspaceComposerCard.defaultBranchUpdateFailed',
                      'Could not update the project default branch. Try again.'
                    )
                  )
                }
              }
        }
      />
      {resetHint ? <p className="text-[11px] text-muted-foreground">{resetHint}</p> : null}
    </div>
  )
}

export default ComposerBaseRefPicker
