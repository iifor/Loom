// This window's Loom account, signed in or out, for tests and screenshots of what waits on sign-in.
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { LoomProfileAuthStatus } from '../../../../shared/loom-profiles/loom-profiles'
import type { NativeChatBotKickoffView } from '../native-chat/native-chat-bot-kickoff-view'

export const LOOM_CONNECTED: LoomProfileAuthStatus = {
  activeProfileId: 'p1',
  configured: true,
  state: 'connected',
  persistence: 'encrypted'
}
export const LOOM_SIGNED_OUT: LoomProfileAuthStatus = { ...LOOM_CONNECTED, state: 'local' }

/** Sign in as the browser would finish it: `before` runs, then the window is signed in. */
export function loomSignIn(before?: () => unknown): AppState['connectCurrentLoomProfile'] {
  return async () => {
    await before?.()
    useAppStore.setState({ loomProfileAuthStatus: LOOM_CONNECTED })
    return { status: 'connected', auth: LOOM_CONNECTED, activeProfileId: 'p1', profiles: [] }
  }
}

/** A bot chat that takes every send. */
export function chatTakingSends(
  send: (text: string) => Promise<boolean>
): NativeChatBotKickoffView {
  return {
    live: false,
    send,
    sendBlockedReason: () => undefined,
    bot: null,
    sessionId: 'chat-1',
    firstScreen: null,
    firstKickoffId: null
  }
}
