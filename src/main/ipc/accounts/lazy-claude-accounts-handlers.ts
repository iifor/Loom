import type { ClaudeAccountService } from '../../claude-accounts/service'
import type { MoveUnheldClaudeSessions } from './claude-accounts'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'

const CLAUDE_ACCOUNT_IPC_CHANNELS = ['claudeAccounts:list'] as const

export function registerLazyClaudeAccountHandlers(
  claudeAccounts: ClaudeAccountService,
  moveUnheldSessions: MoveUnheldClaudeSessions
): void {
  registerLazyIpcHandleGroup(CLAUDE_ACCOUNT_IPC_CHANNELS, async (ipc) => {
    const { registerClaudeAccountIpcHandlers } = await import('./claude-accounts')
    registerClaudeAccountIpcHandlers(claudeAccounts, moveUnheldSessions, ipc)
  })
}
