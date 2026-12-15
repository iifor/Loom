import { isPluginInstallLinkArgument } from '../../../shared/plugins/catalog/plugin-install-link'

/** macOS open-url: claim only links Loom routes, so other schemes keep their default handling. */
export function isRoutedLoomDeepLink(url: string): boolean {
  return isPluginInstallLinkArgument(url)
}
