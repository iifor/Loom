import { ACCOUNT_METHODS } from './accounts'
import { ANTIGRAVITY_ACCOUNT_METHODS } from './antigravity-accounts'
import { USAGE_CREDENTIAL_METHODS } from './usage-credentials'

type AntigravityMethod = (typeof ANTIGRAVITY_ACCOUNT_METHODS)[number]
type AntigravityChatMethod = Extract<
  AntigravityMethod,
  { name: `accounts.antigravityChat${string}` }
>

export const LOCAL_PROVIDER_RPC_METHODS = [
  ...ACCOUNT_METHODS,
  ...ANTIGRAVITY_ACCOUNT_METHODS.filter((method): method is AntigravityChatMethod =>
    method.name.startsWith('accounts.antigravityChat')
  ),
  ...USAGE_CREDENTIAL_METHODS
]
