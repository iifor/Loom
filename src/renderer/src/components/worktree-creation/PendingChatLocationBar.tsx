import React from 'react'
import { ChevronsUpDown, Pencil } from 'lucide-react'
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
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { PendingChatBaseBranchSection } from './PendingChatBaseBranchSection'
import type { ChatLocation } from '@/lib/workspace/creation/chat-location'
import {
  WORKTREE_NAME_KINDS,
  applyWorktreeNameKind,
  detectWorktreeNameKind
} from '@/lib/workspace/creation/project-chat-worktree-name'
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
  const branchFocus = useNativeChatPickerFocusReturn(onFocusComposer)
  const nameFocus = useNativeChatPickerFocusReturn(onFocusComposer)
  const {
    triggerRef: branchTriggerRef,
    notePick: noteBranchPick,
    onInteractOutside: onBranchInteractOutside,
    onCloseAutoFocus: onBranchCloseAutoFocus
  } = branchFocus
  const {
    triggerRef: nameTriggerRef,
    notePick: noteNamePick,
    onInteractOutside: onNameInteractOutside,
    onCloseAutoFocus: onNameCloseAutoFocus
  } = nameFocus

  const [branchOpen, setBranchOpen] = React.useState(false)
  const [nameOpen, setNameOpen] = React.useState(false)
  const [draftName, setDraftName] = React.useState(worktreeName)
  const nameInputRef = React.useRef<HTMLInputElement | null>(null)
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

  const commitWorktreeName = (): void => {
    const trimmed = draftName.trim()
    if (!trimmed) {
      return
    }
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
    noteNamePick()
    setNameOpen(false)
  }

  const handleNameOpenChange = (nextOpen: boolean): void => {
    setNameOpen(nextOpen)
    if (nextOpen) {
      setDraftName(worktreeName)
    }
  }

  const isWorktree = location === 'worktree'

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
        <span className={FOOTER_TEXT}>worktree</span>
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
          <span className={FOOTER_TEXT}>worktree</span>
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

  const worktreeNameAriaLabel = t(
    'auto.components.worktree.creation.PendingNativeChatCreation.editWorktreeNameWithValue',
    'Worktree name: {{name}}',
    { name: worktreeName }
  )

  return (
    <div className="inline-flex min-w-0 flex-wrap items-center gap-0.5">
      <span className="inline-flex h-5.5 items-center pl-1">
        <Checkbox
          id={checkboxId}
          size="sm"
          checked
          aria-label="worktree"
          data-pending-chat-worktree-checkbox=""
          onCheckedChange={(checked) => {
            if (checked !== true) {
              setBranchOpen(false)
              setNameOpen(false)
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
              <span className={FOOTER_TEXT}>worktree</span>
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
          <span className={FOOTER_TEXT}>worktree</span>
        </span>
      )}
      {worktreeName ? (
        <Popover open={nameOpen} onOpenChange={handleNameOpenChange}>
          <PopoverTrigger asChild>
            <Button
              ref={nameTriggerRef}
              type="button"
              variant="ghost"
              size="xs"
              data-pending-chat-worktree-name-trigger=""
              aria-label={worktreeNameAriaLabel}
              title={worktreeNameAriaLabel}
              className="h-5.5 min-w-0 max-w-52 justify-start"
            >
              <Pencil className="size-2.5 shrink-0 opacity-60" aria-hidden />
              <span className={cn(FOOTER_TEXT, 'font-mono')}>{worktreeName}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent
            tone="menu"
            align="start"
            side="top"
            sideOffset={4}
            collisionPadding={8}
            className="w-72"
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              requestAnimationFrame(() => {
                nameInputRef.current?.focus()
                nameInputRef.current?.select()
              })
            }}
            onInteractOutside={onNameInteractOutside}
            onCloseAutoFocus={onNameCloseAutoFocus}
          >
            <form
              className="space-y-2 p-2.5"
              onSubmit={(event) => {
                event.preventDefault()
                commitWorktreeName()
              }}
            >
              <div className="text-xs font-medium text-foreground">
                {t(
                  'auto.components.worktree.creation.PendingNativeChatCreation.worktreeName',
                  'Worktree name'
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {WORKTREE_NAME_KINDS.map((kind) => {
                  const active = detectWorktreeNameKind(draftName) === kind
                  return (
                    <button
                      key={kind}
                      type="button"
                      data-pending-chat-worktree-kind={kind}
                      className={cn(
                        'cursor-pointer rounded px-1.5 py-0.5 font-mono text-[11px] transition-colors',
                        active
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted/70 text-muted-foreground hover:bg-accent hover:text-foreground'
                      )}
                      onClick={() => {
                        setDraftName((prev) => applyWorktreeNameKind(prev, kind))
                        nameInputRef.current?.focus()
                      }}
                    >
                      {kind}
                    </button>
                  )
                })}
              </div>
              <Input
                ref={nameInputRef}
                density="compact"
                variant="code"
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
                placeholder={t(
                  'auto.components.worktree.creation.PendingNativeChatCreation.worktreeNamePlaceholder',
                  'Enter worktree name'
                )}
                data-pending-chat-worktree-name-input=""
              />
              <div className="flex items-center justify-end gap-1.5">
                <Button type="button" variant="ghost" size="xs" onClick={() => setNameOpen(false)}>
                  {t(
                    'auto.components.worktree.creation.WorktreeCreationPanel.532aea14ce',
                    'Cancel'
                  )}
                </Button>
                <Button type="submit" size="xs" disabled={!draftName.trim()}>
                  {t(
                    'auto.components.worktree.creation.PendingNativeChatCreation.saveName',
                    'Save'
                  )}
                </Button>
              </div>
            </form>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  )
}
