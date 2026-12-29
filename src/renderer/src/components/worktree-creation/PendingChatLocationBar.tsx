import React from 'react'
import { ChevronsUpDown } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { findIndexedRepoOwnerForHost } from '@/lib/workspace/ownership/repo-owner-index'
import { getRepoRowsBehindMap } from '@/store/repos/repository-catalog-index'
import { worktreeBelongsToHost } from '@/store/repos/repo-host-identity'
import { useRepoMap } from '@/store/repos/use-repository-catalog'
import { useWorktreesForRepo } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useNativeChatPickerFocusReturn } from '@/components/native-chat/composer/focus/native-chat-picker-focus-return'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { PendingChatBaseBranchSection } from './PendingChatBaseBranchSection'
import { PendingChatWorktreeNamePopover } from './PendingChatWorktreeNamePopover'
import type { ChatLocation } from '@/lib/workspace/creation/chat-location'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { branchRefLabel } from '../../../../shared/git/refs/branch-ref-label'
import { getWorktreeGitIdentityDisplay } from '../../../../shared/worktree/row-display/git-identity-display'

const FOOTER_TEXT =
  'min-w-0 overflow-x-clip text-ellipsis text-2xs whitespace-nowrap [text-box:trim-both_cap_alphabetic]'

export function PendingChatLocationBar({
  creationId,
  repoId,
  sourceWorktreeId,
  baseBranch,
  worktreeName,
  executionHostId,
  location,
  readOnly = false,
  onLocationChange,
  onFocusComposer
}: {
  creationId: string
  repoId: string
  sourceWorktreeId?: string
  baseBranch: string | undefined
  worktreeName: string
  executionHostId: ExecutionHostId | undefined
  location: ChatLocation
  readOnly?: boolean
  onLocationChange: (next: ChatLocation) => void
  onFocusComposer: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const {
    triggerRef: branchTriggerRef,
    notePick: noteBranchPick,
    onInteractOutside: onBranchInteractOutside,
    onCloseAutoFocus: onBranchCloseAutoFocus
  } = useNativeChatPickerFocusReturn(onFocusComposer)

  const [branchOpen, setBranchOpen] = React.useState(false)
  const checkboxId = React.useId()

  const repoMap = useRepoMap()
  const repo = executionHostId
    ? findIndexedRepoOwnerForHost(getRepoRowsBehindMap(repoMap, repoId), repoId, executionHostId)
    : repoMap.get(repoId)
  const repoWorktrees = useWorktreesForRepo(repoId)
  const hostWorktrees = React.useMemo(
    () =>
      executionHostId
        ? repoWorktrees.filter((row) => worktreeBelongsToHost(row, executionHostId))
        : repoWorktrees,
    [executionHostId, repoWorktrees]
  )
  const updateRepo = useAppStore((state) => state.updateRepo)

  const mainWorktree =
    (sourceWorktreeId ? hostWorktrees.find((row) => row.id === sourceWorktreeId) : undefined) ??
    hostWorktrees.find((row) => row.isMainWorktree)
  const gitIdentity = mainWorktree
    ? getWorktreeGitIdentityDisplay({ branch: mainWorktree.branch, head: mainWorktree.head })
    : null
  const currentBranchLabel =
    gitIdentity?.kind === 'branch' ? gitIdentity.branchName : gitIdentity?.shortHead
  const currentBranchRef =
    gitIdentity?.kind === 'branch' ? `refs/heads/${gitIdentity.branchName}` : undefined

  const worktreeBaseLabel = baseBranch
    ? branchRefLabel(baseBranch)
    : (currentBranchLabel ??
      (repo?.worktreeBaseRef ? branchRefLabel(repo.worktreeBaseRef) : undefined))

  const updateBaseBranch = (nextBaseBranch: string | undefined): void => {
    const store = useAppStore.getState()
    const current = store.pendingWorktreeCreations[creationId]
    if (current?.chatLocation === 'undecided') {
      store.updatePendingWorktreeCreation(creationId, {
        request: { ...current.request, baseBranch: nextBaseBranch }
      })
    }
  }

  const saveWorktreeName = (trimmed: string): void => {
    const store = useAppStore.getState()
    const current = store.pendingWorktreeCreations[creationId]
    if (current?.chatLocation === 'undecided') {
      store.updatePendingWorktreeCreation(creationId, {
        request: {
          ...current.request,
          name: trimmed,
          displayName: trimmed,
          nameWasGenerated: false,
          pendingFirstAgentMessageRename: false
        }
      })
    }
  }

  const isWorktree = location === 'worktree'
  const worktreeToggleLabel = t(
    'auto.components.worktree.creation.PendingNativeChatCreation.worktreeToggle',
    'Worktree'
  )

  if (!isWorktree) {
    return (
      <label
        htmlFor={checkboxId}
        className="inline-flex h-5.5 cursor-pointer select-none items-center gap-1.5 px-1 text-2xs text-chat-foreground-faint transition-colors hover:text-foreground"
      >
        <Checkbox
          id={checkboxId}
          size="sm"
          checked={false}
          disabled={readOnly}
          data-pending-chat-worktree-checkbox=""
          onCheckedChange={(checked) => {
            if (!readOnly && checked === true) {
              onLocationChange('worktree')
            }
          }}
        />
        <span className={FOOTER_TEXT}>{worktreeToggleLabel}</span>
      </label>
    )
  }

  if (readOnly) {
    return (
      <div
        data-pending-chat-location-readonly=""
        className="inline-flex h-5.5 min-w-0 items-center gap-1.5 px-1 text-2xs text-chat-foreground-faint"
      >
        <Checkbox size="sm" checked disabled data-pending-chat-worktree-checkbox="" />
        <span className="inline-flex min-w-0 items-center gap-1">
          <span className={FOOTER_TEXT}>{worktreeToggleLabel}</span>
          {worktreeBaseLabel ? (
            <>
              <span className="shrink-0 opacity-50" aria-hidden>
                ·
              </span>
              <span className={cn(FOOTER_TEXT, 'font-mono')}>{worktreeBaseLabel}</span>
            </>
          ) : null}
        </span>
        {worktreeName ? (
          <>
            <span className="shrink-0 opacity-40" aria-hidden>
              /
            </span>
            <span className={cn(FOOTER_TEXT, 'max-w-52 font-mono')} title={worktreeName}>
              {worktreeName}
            </span>
          </>
        ) : null}
      </div>
    )
  }

  const baseBranchAriaLabel = worktreeBaseLabel
    ? t(
        'auto.components.worktree.creation.PendingNativeChatCreation.selectBaseBranchWithValue',
        'Worktree base branch: {{branch}}',
        { branch: worktreeBaseLabel }
      )
    : t(
        'auto.components.worktree.creation.PendingNativeChatCreation.selectBaseBranch',
        'Select worktree base branch'
      )

  return (
    <div className="inline-flex min-w-0 flex-wrap items-center gap-0.5">
      <span className="inline-flex h-5.5 items-center pl-1">
        <Checkbox
          id={checkboxId}
          size="sm"
          checked
          aria-label={worktreeToggleLabel}
          data-pending-chat-worktree-checkbox=""
          onCheckedChange={(checked) => {
            if (checked !== true) {
              setBranchOpen(false)
              onLocationChange('main')
            }
          }}
        />
      </span>
      {repo ? (
        <Popover open={branchOpen} onOpenChange={setBranchOpen}>
          <PopoverTrigger asChild>
            <Button
              ref={branchTriggerRef}
              type="button"
              variant="ghost"
              size="xs"
              data-pending-chat-base-branch-trigger=""
              aria-label={baseBranchAriaLabel}
              title={baseBranchAriaLabel}
              className="h-5.5 min-w-0 max-w-44 justify-start"
            >
              <span className={FOOTER_TEXT}>{worktreeToggleLabel}</span>
              {worktreeBaseLabel ? (
                <>
                  <span className="shrink-0 opacity-50" aria-hidden>
                    ·
                  </span>
                  <span className={cn(FOOTER_TEXT, 'font-mono')}>{worktreeBaseLabel}</span>
                </>
              ) : null}
              <ChevronsUpDown className="size-3 shrink-0 opacity-60" aria-hidden />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            tone="menu"
            align="start"
            side="top"
            sideOffset={4}
            collisionPadding={8}
            className="w-72"
            onInteractOutside={onBranchInteractOutside}
            onCloseAutoFocus={onBranchCloseAutoFocus}
          >
            <PendingChatBaseBranchSection
              key={executionHostId ? JSON.stringify([executionHostId, repoId]) : repoId}
              repo={repo}
              worktrees={hostWorktrees}
              value={baseBranch}
              currentBranchRef={currentBranchRef}
              currentBranchLabel={currentBranchLabel}
              autoFocusSearch={branchOpen}
              onSelect={(nextBaseBranch) => {
                noteBranchPick()
                updateBaseBranch(nextBaseBranch)
                setBranchOpen(false)
              }}
              onSetDefault={async (nextBaseBranch) => {
                const updated = await updateRepo(
                  repoId,
                  { worktreeBaseRef: nextBaseBranch },
                  { hostId: getRepoExecutionHostId(repo) }
                )
                if (!updated) {
                  toast.error(
                    t(
                      'auto.components.NewWorkspaceComposerCard.defaultBranchUpdateFailed',
                      'Could not update the project default branch. Try again.'
                    )
                  )
                }
              }}
            />
          </PopoverContent>
        </Popover>
      ) : (
        <span className="inline-flex h-5.5 items-center px-1 text-2xs">
          <span className={FOOTER_TEXT}>{worktreeToggleLabel}</span>
        </span>
      )}
      {worktreeName ? (
        <PendingChatWorktreeNamePopover
          worktreeName={worktreeName}
          onSave={saveWorktreeName}
          onFocusComposer={onFocusComposer}
        />
      ) : null}
    </div>
  )
}
