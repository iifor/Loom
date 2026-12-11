import { useAppStore } from '@/store/index'
import { captureLinkOpenIntent } from '@/lib/links/placement/link-open-intent'
import { beginLinkOpenRequest } from '@/lib/links/link-open-request'
import { useContext, useEffect, useRef, useState } from 'react'
import { SquareArrowOutUpRight } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { openFileInBrowserTab } from '@/lib/browser/documents/file-preview'
import { NATIVE_CHAT_VISUAL_RESERVED_HEIGHT, NativeChatVisualFrame } from './NativeChatVisualFrame'
import { observeTranscriptVisibility } from '../images/native-chat-image-visibility'
import { NativeChatForwardedGestureContext } from '../../viewport/scroll/native-chat-reader-scroll-input'
import { useNativeChatPaneVisible } from '../../pane/ownership/native-chat-pane-lifetime'
import { peekCachedNativeChatVisual } from './native-chat-visual-read-client'
import { useNativeChatVisualDocument } from './use-native-chat-visual-document'
import type { NativeChatVisualOwner } from './native-chat-visual-owner'

export function NativeChatVisualUnavailable(): React.JSX.Element {
  const t = useTranslate()
  return (
    <p className="my-2 text-xs text-chat-foreground-faint last:mb-0">
      {t('components.native-chat.visualUnavailable', 'Visualization unavailable')}
    </p>
  )
}

/** Opens the visual like any HTML file of the chat's workspace: rendered, its source a click away. */
function openNativeChatVisualFile(owner: NativeChatVisualOwner, path: string): void {
  const isCurrentRequest = beginLinkOpenRequest()
  const linkIntent = captureLinkOpenIntent(useAppStore.getState(), owner.worktreeId, owner.tabId)
  const plan = openFileInBrowserTab({
    filePath: path,
    worktreeId: owner.worktreeId,
    ...(owner.tabId ? { linkContext: { linkIntent, isCurrentRequest } } : {})
  })
  if (plan.status === 'unsupported') {
    toast.error(plan.message)
  }
}

/** Mount near the viewport, then keep the frame mounted so interactive state survives scrolling away. */
export function NativeChatInlineVisual({
  owner,
  file,
  title
}: {
  owner: NativeChatVisualOwner
  file: string
  title: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [near, setNear] = useState(
    () =>
      peekCachedNativeChatVisual({
        target: owner.target,
        sessionId: owner.sessionId,
        file
      }) !== null
  )
  const [retired, setRetired] = useState(false)
  const isVisible = useNativeChatPaneVisible()
  const forwardGesture = useContext(NativeChatForwardedGestureContext)
  const state = useNativeChatVisualDocument(
    { target: owner.target, sessionId: owner.sessionId, file },
    near && isVisible
  )

  useEffect(() => {
    const element = boxRef.current
    if (!element || near) {
      return
    }
    return observeTranscriptVisibility(element, (visible) => {
      if (visible) {
        setNear(true)
      }
    })
  }, [near])

  if (retired || state.status === 'unavailable') {
    return <NativeChatVisualUnavailable />
  }
  const label = title ?? file
  const openLabel = t('components.native-chat.visualOpenInNewTab', 'Open in new tab')

  return (
    <div ref={boxRef} className="group/visual my-3 last:mb-0">
      {state.status === 'ready' && near && isVisible ? (
        <>
          {/* Above the frame, not over it: the page owns every pixel of its box. */}
          <div className="flex items-center justify-end gap-1 pb-1 transition-opacity can-hover:opacity-0 group-hover/visual:opacity-100 focus-within:opacity-100">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon-xs"
                  aria-label={openLabel}
                  onClick={() => openNativeChatVisualFile(owner, state.document.path)}
                >
                  <SquareArrowOutUpRight />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {openLabel}
              </TooltipContent>
            </Tooltip>
          </div>
          <NativeChatVisualFrame
            document={state.document}
            title={label}
            themeScope={boxRef}
            onRetired={() => setRetired(true)}
            onReaderGesture={forwardGesture ?? undefined}
          />
        </>
      ) : (
        <div
          role="status"
          aria-label={t('components.native-chat.visualLoading', 'Loading visualization')}
          className="w-full rounded-md bg-muted/30"
          style={{ height: NATIVE_CHAT_VISUAL_RESERVED_HEIGHT }}
        />
      )}
    </div>
  )
}
