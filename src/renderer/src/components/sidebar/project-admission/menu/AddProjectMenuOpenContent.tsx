import React, { useCallback, useRef } from 'react'
import { FolderOpen, Globe, Plus, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut
} from '@/components/ui/dropdown-menu'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type {
  AddProjectMenuAction,
  AddRepoDialogEntryRequest
} from '../dialog/add-repo-dialog-types'
import { launchAddProjectMenuAction } from './launch-add-project-menu-action'

const ACTION_ITEMS: readonly {
  action: AddProjectMenuAction
  Icon: LucideIcon
  label: (t: Translate) => string
  showShortcut?: boolean
}[] = [
  {
    action: 'browse',
    Icon: FolderOpen,
    label: (t) => t('auto.components.sidebar.AddProjectMenu.browseFolder', 'Browse folder…'),
    showShortcut: true
  },
  {
    action: 'clone',
    Icon: Globe,
    label: (t) => t('auto.components.sidebar.AddProjectMenu.cloneFromUrl', 'Clone from URL…')
  },
  {
    action: 'create',
    Icon: Plus,
    label: (t) =>
      t('auto.components.sidebar.AddProjectMenu.createNewProject', 'Create new project…')
  }
]

export function AddProjectMenuOpenContent({
  onOpenEntryRequest,
  onBeforeLaunchAction,
  onNavigateBack,
  onCloseAutoFocus,
  onCloseMenu,
  autoFocusFirstItem,
  side,
  align,
  sideOffset,
  preserveWorkspaceBoardOpen,
  rowVariant = 'default'
}: {
  onOpenEntryRequest: (request: AddRepoDialogEntryRequest) => void
  onBeforeLaunchAction?: () => void
  onNavigateBack?: () => void
  onCloseAutoFocus?: (event: Event) => void
  onCloseMenu: () => void
  autoFocusFirstItem: boolean
  side: 'top' | 'right' | 'bottom' | 'left'
  align: 'start' | 'center' | 'end'
  sideOffset: number
  preserveWorkspaceBoardOpen: boolean
  rowVariant?: 'default' | 'combobox'
}): React.JSX.Element {
  const t = useTranslate()
  const browseItemRef = useRef<HTMLDivElement>(null)
  const handleSelectAction = useCallback(
    (action: AddProjectMenuAction) => {
      onCloseMenu()
      onBeforeLaunchAction?.()
      // Why: the menu is already closed, so a native picker failure needs a visible error.
      launchAddProjectMenuAction({
        action,
        hostId: LOCAL_EXECUTION_HOST_ID,
        onOpenEntryRequest
      }).catch((err: unknown) => toast.error(err instanceof Error ? err.message : String(err)))
    },
    [onBeforeLaunchAction, onCloseMenu, onOpenEntryRequest]
  )

  const isComboboxRows = rowVariant === 'combobox'

  return (
    <DropdownMenuContent
      side={side}
      align={align}
      sideOffset={sideOffset}
      collisionPadding={8}
      className="w-60 max-w-[calc(100vw-16px)]"
      data-add-project-menu=""
      data-workspace-board-preserve-open={preserveWorkspaceBoardOpen ? '' : undefined}
      onCloseAutoFocus={onCloseAutoFocus}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        if (autoFocusFirstItem) {
          browseItemRef.current?.focus()
        }
      }}
      onKeyDown={(event) => {
        if (!onNavigateBack) {
          return
        }
        if (event.key === 'ArrowLeft' || event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onCloseMenu()
          onNavigateBack()
        }
      }}
    >
      <div
        className={cn(
          'flex items-center justify-between gap-2',
          isComboboxRows ? 'h-8 px-2.5' : 'min-h-[26px] py-0.5 pr-1 pl-2.5'
        )}
      >
        <span className="shrink-0 text-2xs font-semibold text-muted-foreground select-none">
          {t('auto.components.sidebar.SidebarHeader.addProject', 'Add project')}
        </span>
      </div>
      {ACTION_ITEMS.map(({ action, Icon, label, showShortcut }) => (
        <DropdownMenuItem
          key={action}
          ref={action === 'browse' ? browseItemRef : undefined}
          variant={isComboboxRows ? 'combobox' : 'default'}
          onSelect={() => handleSelectAction(action)}
        >
          {isComboboxRows ? (
            <span className="flex size-4 shrink-0 items-center justify-center">
              <Icon className="size-3.5 text-muted-foreground" />
            </span>
          ) : (
            <Icon />
          )}
          <span className="truncate">{label(t)}</span>
          {showShortcut ? <DropdownMenuShortcut>↵</DropdownMenuShortcut> : null}
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  )
}
