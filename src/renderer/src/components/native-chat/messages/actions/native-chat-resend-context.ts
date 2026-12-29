import { createContext } from 'react'

export type NativeChatResendSurface = {
  /** Resend an earlier user prompt (immediately when idle, or queued when busy). */
  resend: (messageId: string) => void
  /** Why resending is unavailable right now, if any. */
  disabledReason?: string
}

/** Resend action offered by structured chat rows; absent where resending is unavailable. */
export const NativeChatResendContext = createContext<NativeChatResendSurface | undefined>(undefined)
