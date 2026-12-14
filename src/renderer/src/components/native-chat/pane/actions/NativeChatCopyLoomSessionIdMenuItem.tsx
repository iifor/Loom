import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'

export type CopyLoomIdMenuItemCopy = {
  label: string
  tooltip: string
  copied: string
  failed: string
}

// Module level: React Compiler can't lower try/catch/finally inside a component.
async function copyLoomId(
  resolveLoomSessionId: () => Promise<string | null>,
  copy: CopyLoomIdMenuItemCopy,
  onSettled: (() => void) | undefined
): Promise<void> {
  try {
    const loomSessionId = await resolveLoomSessionId()
    if (loomSessionId) {
      await window.api.ui.writeClipboardText(loomSessionId)
      toast.success(copy.copied)
    } else {
      toast.error(copy.failed)
    }
  } catch {
    toast.error(copy.failed)
  } finally {
    onSettled?.()
  }
}

/** Copies a Loom id the host resolves at click, `loom_session_id:<id>`; null resolves as a failure. */
export function CopyLoomIdMenuItem({
  resolveLoomSessionId,
  copy,
  onSettled
}: {
  resolveLoomSessionId: () => Promise<string | null>
  copy: CopyLoomIdMenuItemCopy
  onSettled?: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenuItem onSelect={() => void copyLoomId(resolveLoomSessionId, copy, onSettled)}>
          <Copy />
          {copy.label}
        </DropdownMenuItem>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} className="max-w-[220px]">
        {copy.tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

/** Copies the chat's Loom session ID from the host: `loom_session_id:<root>`, which `/clear` keeps. */
export function NativeChatCopyLoomSessionIdMenuItem({
  resolveLoomSessionId
}: {
  resolveLoomSessionId: () => Promise<string | null>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <CopyLoomIdMenuItem
      resolveLoomSessionId={resolveLoomSessionId}
      copy={{
        label: t('components.native-chat.contextMenu.copyLoomSessionId', 'Copy Loom Session ID'),
        tooltip: t(
          'components.native-chat.contextMenu.loomSessionIdTooltip',
          "Loom's ID for this chat, separate from the agent CLI's own session ID. Agents use it to refer to each other through Loom."
        ),
        copied: t(
          'components.native-chat.contextMenu.loomSessionIdCopied',
          'Loom session ID copied'
        ),
        failed: t(
          'components.native-chat.contextMenu.loomSessionIdCopyFailed',
          'Unable to copy Loom session ID'
        )
      }}
    />
  )
}
