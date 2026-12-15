import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { NATIVE_CHAT_USAGE_LIMIT_CONTINUE_SETTING_SECTION_ID } from '../../settings/chat/native-chat-usage-limit-continue-setting-target'

/** Whether Loom will send the continue itself at the reset, as a usage-limit row shows it. */
export type NativeChatUsageLimitAutoContinueState =
  | { kind: 'off'; resume?: () => void; resumeDisabled?: boolean }
  | {
      kind: 'scheduled'
      resetsAt: number
      cancel: () => void
      cancelDisabled?: boolean
      resume?: () => void
      resumeDisabled?: boolean
    }
  | { kind: 'cancelled'; resume?: () => void; resumeDisabled?: boolean }

export function openUsageLimitContinueSetting(): void {
  const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
  openSettingsTarget({
    pane: 'chat',
    repoId: null,
    // Only this machine's chats link here, whatever host the Settings picker last showed.
    hostScope: { kind: 'local' },
    sectionId: NATIVE_CHAT_USAGE_LIMIT_CONTINUE_SETTING_SECTION_ID
  })
  openSettingsPage()
}

/** Turns the setting on in place; the host re-reads it and schedules the chat. */
export function turnOnUsageLimitAutoContinue(): void {
  void useAppStore.getState().updateSettings({ nativeChatAutoContinueAfterUsageLimit: true })
}

export async function selectResumeOnUsageReset(): Promise<boolean> {
  try {
    await useAppStore
      .getState()
      .updateSettingsOrThrow({ nativeChatAutoContinueAfterUsageLimit: true })
    return true
  } catch {
    toast.error(
      translate(
        'components.native-chat.usageLimitAutoContinue.resumeFailed',
        "Couldn't re-enable automatic continuation. Try again."
      )
    )
    return false
  }
}
