import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { SshResolvedConfig } from '../config/ssh-g-config-resolution'
import { isOpenSshConfigBackedTarget } from '../system-transport/system-ssh-args'

/** Where a target connects once its stored fields are merged with `ssh -G`. */
export function resolveEffectiveSshEndpoint(
  target: SshTarget,
  resolved: SshResolvedConfig | null
): { host: string; port: number; username: string } {
  return {
    host: resolveEffectiveHost(target, resolved),
    port: resolveEffectivePort(target, resolved),
    username:
      isOpenSshConfigBackedTarget(target) && resolved
        ? (resolved.user ?? target.username)
        : target.username || resolved?.user || ''
  }
}

function resolveEffectiveHost(target: SshTarget, resolved: SshResolvedConfig | null): string {
  if (isOpenSshConfigBackedTarget(target) && resolved?.hostname) {
    return resolved.hostname
  }
  if (shouldUseResolvedEndpoint(target, resolved)) {
    return resolved!.hostname
  }
  return target.host || resolved?.hostname || target.label
}

function resolveEffectivePort(target: SshTarget, resolved: SshResolvedConfig | null): number {
  if (isOpenSshConfigBackedTarget(target) && resolved) {
    return resolved.port || target.port || 22
  }
  // Config aliases persist default22 even when Include/wildcard rules resolve a different port.
  if (target.configHost && target.port === 22 && resolved?.port) {
    return resolved.port
  }
  return target.port || resolved?.port || 22
}

function shouldUseResolvedEndpoint(target: SshTarget, resolved: SshResolvedConfig | null): boolean {
  if (!target.configHost || !resolved?.hostname) {
    return false
  }
  const host = target.host.trim()
  return host === '' || host === target.configHost || host === target.label
}
