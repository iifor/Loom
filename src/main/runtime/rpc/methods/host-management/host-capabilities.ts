import { defineMethod } from '../../core'
import { isWindowsPwshInstalledAsync } from '../../../../providers/shell-launch/windows/powershell-launch-async'
import { isGitBashAvailable } from '../../../../pty/shell-startup/git-bash'

export const HOST_CAPABILITY_METHODS = [
  defineMethod({
    name: 'host.platform',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => ({ platform: process.platform })
  }),
  defineMethod({
    name: 'host.pwsh.isAvailable',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => isWindowsPwshInstalledAsync()
  }),
  defineMethod({
    name: 'host.gitBash.isAvailable',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => isGitBashAvailable()
  })
]
