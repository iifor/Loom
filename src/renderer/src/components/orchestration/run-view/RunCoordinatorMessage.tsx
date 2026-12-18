import React, { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { toast } from 'sonner'

export function RunCoordinatorMessage({
  active,
  onSend,
  onOpenChat
}: {
  active: boolean
  onSend: (text: string) => 'sent' | 'draft'
  onOpenChat: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [draft, setDraft] = useState('')
  if (!active) {
    return null
  }
  const label = t('orchestration.run.messageCoordinator', 'Message the coordinator')
  return (
    <form
      className="flex shrink-0 items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        const text = draft.trim()
        if (!text) {
          return
        }
        const result = onSend(text)
        setDraft('')
        if (result === 'draft') {
          onOpenChat()
          toast.message(
            t(
              'orchestration.run.needsYou.draft',
              'Your reply is waiting in the coordinator chat; send it there'
            )
          )
        } else {
          toast.success(t('orchestration.run.needsYou.sent', 'Sent to the coordinator'))
        }
      }}
    >
      <Textarea
        rows={1}
        className="min-h-8 max-h-24 flex-1 resize-none"
        value={draft}
        placeholder={label}
        aria-label={label}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }
        }}
      />
      <Button type="submit" size="sm" variant="outline" disabled={!draft.trim()}>
        {t('orchestration.run.needsYou.send', 'Send')}
      </Button>
    </form>
  )
}
