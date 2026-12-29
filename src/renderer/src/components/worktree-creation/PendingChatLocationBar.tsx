import React from 'react'
import { ChevronsUpDown, GitBranchPlus, Home } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { ComposerBaseRefPicker } from '@/components/new-workspace/branch-selection/ComposerBaseRefPicker'
import { useNativeChatPickerFocusReturn } from '@/components/native-chat/composer/focus/native-chat-picker-focus-return'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { ChatLocation } from '@/lib/workspace/creation/chat-location'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

export function PendingChatLocationBar({
  creationId,
  repoId,
  baseBranch,
  executionHostId,
  location,
  onLocationChange,
  onFocusComposer
}: {
  creationId: string
  repoId: string
  baseBranch: string | undefined
  executionHostId: ExecutionHostId | undefined
  location: ChatLocation
  onLocationChange: (next: ChatLocation) => void
  onFocusComposer: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const focusReturn = useNativeChatPickerFocusReturn(onFocusComposer)
  const labels: Record<ChatLocation, string> = {
    worktree: t(
      'auto.components.worktree.creation.PendingNativeChatCreation.worktree',
      'New worktree'
    ),
    main: t('auto.components.worktree.creation.PendingNativeChatCreation.main', 'Main checkout')
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-0.5">
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                ref={focusReturn.triggerRef}
                type="button"
                variant="ghost"
                size="xs"
                data-pending-chat-location-trigger=""
                aria-label={labels[location]}
                className="h-5.5"
              >
                {location === 'worktree' ? (
                  <GitBranchPlus className="size-3 shrink-0" aria-hidden />
                ) : (
                  <Home className="size-3 shrink-0" aria-hidden />
                )}
                <ChevronsUpDown className="size-3 shrink-0 opacity-60" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {labels[location]}
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent
          align="start"
          side="top"
          sideOffset={4}
          collisionPadding={8}
          onInteractOutside={focusReturn.onInteractOutside}
          onCloseAutoFocus={focusReturn.onCloseAutoFocus}
        >
          <DropdownMenuRadioGroup
            value={location}
            onValueChange={(next) => {
              if (next === 'worktree' || next === 'main') {
                focusReturn.notePick()
                onLocationChange(next)
              }
            }}
          >
            {(['worktree', 'main'] as const).map((option) => (
              <DropdownMenuRadioItem key={option} value={option}>
                {option === 'worktree' ? (
                  <GitBranchPlus className="size-3.5 shrink-0" aria-hidden />
                ) : (
                  <Home className="size-3.5 shrink-0" aria-hidden />
                )}
                <span>{labels[option]}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {location === 'worktree' && executionHostId ? (
        <ComposerBaseRefPicker
          repoId={repoId}
          chat={{ hostId: executionHostId, focusComposer: onFocusComposer }}
          baseBranch={baseBranch}
          onBaseBranchChange={(nextBaseBranch) => {
            const store = useAppStore.getState()
            const current = store.pendingWorktreeCreations[creationId]
            if (current?.chatLocation === 'undecided') {
              store.updatePendingWorktreeCreation(creationId, {
                request: { ...current.request, baseBranch: nextBaseBranch }
              })
            }
          }}
        />
      ) : null}
    </div>
  )
}
