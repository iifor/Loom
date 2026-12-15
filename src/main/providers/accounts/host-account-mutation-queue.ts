import type { OrderedAccountProvider } from '../../../shared/agent-accounts/provider-account-order'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
type HostSelectionSettings = Partial<
  Pick<
    GlobalSettings,
    | 'activeClaudeManagedAccountId'
    | 'activeClaudeManagedAccountIdsByRuntime'
    | 'activeCodexManagedAccountId'
    | 'activeCodexManagedAccountIdsByRuntime'
  >
>

export function markManagedAccountSignedOut<
  T extends { id: string; lastAuthenticatedAt: number; signedOutAt?: number }
>(accounts: readonly T[], accountId: string, signedOutAt: number): T[] | null {
  const match = accounts.find((account) => account.id === accountId)
  if (
    !match ||
    match.lastAuthenticatedAt > signedOutAt ||
    (match.signedOutAt ?? 0) >= signedOutAt
  ) {
    return null
  }
  return accounts.map((account) =>
    account.id === accountId ? { ...account, signedOutAt } : account
  )
}

export function hostSelectionId(
  provider: OrderedAccountProvider,
  settings: HostSelectionSettings
): string | null {
  return provider === 'claude'
    ? (settings.activeClaudeManagedAccountIdsByRuntime?.host ??
        settings.activeClaudeManagedAccountId ??
        null)
    : (settings.activeCodexManagedAccountIdsByRuntime?.host ??
        settings.activeCodexManagedAccountId ??
        null)
}

const KEY = 'accounts'

export class HostAccountMutationQueue {
  private readonly queue = new Map<string, Promise<void>>()

  person<T>(change: () => Promise<T>): Promise<T> {
    return runKeyedSerializedOperation(this.queue, KEY, change)
  }
}
