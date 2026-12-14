import { stripCredentialsFromMessage } from '../../git/remotes/git-remote-error'
import type { LoomVmRecipe } from '../../workspace-setup/loom-yaml-hook-types'

export function getProvisionedRootRecipeRepoUrl(
  checkoutMode: LoomVmRecipe['checkoutMode'],
  remoteUrl: string | undefined
): string | undefined {
  if (checkoutMode !== 'provisioned-root' || !remoteUrl) {
    return undefined
  }
  return stripCredentialsFromMessage(remoteUrl)
}
