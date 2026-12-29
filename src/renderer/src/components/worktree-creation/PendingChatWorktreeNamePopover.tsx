import React from 'react'
import { Pencil } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useNativeChatPickerFocusReturn } from '@/components/native-chat/composer/focus/native-chat-picker-focus-return'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  WORKTREE_NAME_KINDS,
  applyWorktreeNameKind,
  detectWorktreeNameKind
} from '@/lib/workspace/creation/project-chat-worktree-name'

const FOOTER_TEXT =
  'min-w-0 overflow-x-clip text-ellipsis text-2xs whitespace-nowrap [text-box:trim-both_cap_alphabetic]'

export function PendingChatWorktreeNamePopover({
  worktreeName,
  onSave,
  onFocusComposer
}: {
  worktreeName: string
  onSave: (trimmedName: string) => void
  onFocusComposer: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { triggerRef, notePick, onInteractOutside, onCloseAutoFocus } =
    useNativeChatPickerFocusReturn(onFocusComposer)
  const [open, setOpen] = React.useState(false)
  const [draftName, setDraftName] = React.useState(worktreeName)
  const inputRef = React.useRef<HTMLInputElement | null>(null)

  const handleOpenChange = (nextOpen: boolean): void => {
    setOpen(nextOpen)
    if (nextOpen) {
      setDraftName(worktreeName)
    }
  }

  const commit = (): void => {
    const trimmed = draftName.trim()
    if (!trimmed) {
      return
    }
    onSave(trimmed)
    notePick()
    setOpen(false)
  }

  const ariaLabel = t(
    'auto.components.worktree.creation.PendingNativeChatCreation.editWorktreeNameWithValue',
    'Worktree name: {{name}}',
    { name: worktreeName }
  )

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="xs"
          data-pending-chat-worktree-name-trigger=""
          aria-label={ariaLabel}
          title={ariaLabel}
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
            inputRef.current?.focus()
            inputRef.current?.select()
          })
        }}
        onInteractOutside={onInteractOutside}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <form
          className="space-y-2 p-2.5"
          onSubmit={(event) => {
            event.preventDefault()
            commit()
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
                    inputRef.current?.focus()
                  }}
                >
                  {kind}
                </button>
              )
            })}
          </div>
          <Input
            ref={inputRef}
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
            <Button type="button" variant="ghost" size="xs" onClick={() => setOpen(false)}>
              {t('auto.components.worktree.creation.WorktreeCreationPanel.532aea14ce', 'Cancel')}
            </Button>
            <Button type="submit" size="xs" disabled={!draftName.trim()}>
              {t('auto.components.worktree.creation.PendingNativeChatCreation.saveName', 'Save')}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
