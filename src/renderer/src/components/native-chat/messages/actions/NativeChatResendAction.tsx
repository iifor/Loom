import { RotateCw } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatResendSurface } from './native-chat-resend-context'

export function NativeChatResendAction({
  messageId,
  resend
}: {
  messageId: string
  resend: NativeChatResendSurface
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('components.native-chat.resend.action', 'Resend')
  const disabled = resend.disabledReason !== undefined
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-native-chat-resend-action=""
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-chat-foreground-faint transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-50 [[data-native-chat-subagent-view]_&]:hidden"
          aria-label={label}
          aria-description={resend.disabledReason || undefined}
          aria-disabled={disabled}
          onClick={() => {
            if (!disabled) {
              resend.resend(messageId)
            }
          }}
        >
          <RotateCw className="size-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {resend.disabledReason || label}
      </TooltipContent>
    </Tooltip>
  )
}
