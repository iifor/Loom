import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { isRuntimeScopeForbiddenError } from '../../../../runtime/rpc/calls/runtime-rpc-result'
import { RUNTIME_SCOPE_FORBIDDEN_TOAST_ID } from './worktree-slice-constants'

export function notifyRuntimeScopeForbiddenIfNeeded(error: unknown): boolean {
  if (!isRuntimeScopeForbiddenError(error)) {
    return false
  }
  toast.error(
    translate(
      'auto.components.settings.RuntimeHostAccessForm.invalidLinkHelp',
      'Generate a new access link on the other host and try again.'
    ),
    { id: RUNTIME_SCOPE_FORBIDDEN_TOAST_ID }
  )
  return true
}
