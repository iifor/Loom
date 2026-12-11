import { SHARE_SCOPED } from '../../../../../shared/bots/bot-share-rpc-methods'
import { defineMethod } from '../../core'
import { getPublishedHostDescriptor } from '../../../hosts/platform-probe/host-descriptor'
import { StatusGetParams } from '../../../../../shared/rpc-contract/host-management/status-params'
import { readHostMachineWithin } from '../../../hosts/platform-probe/runtime-host-machine'
import { MACHINE_NAME_PUBLISH_WAIT_MS } from '../../../hosts/platform-probe/runtime-machine-name'
import { botShareScopedView } from '../../../../bots/team-share/bot-share-scoped-view'
import { workspaceTeammateOf } from '../../../../bots/team-share/agent-workspace-tracker'
import { warmGitBashAvailabilityWithin } from '../../../../pty/shell-startup/git-bash'
import { sessionTabsHideAllAgentSessions } from '../session-tabs/session-tab-agent-status-projection'

export const STATUS_METHODS = [
  defineMethod({
    name: 'status.get',
    permission: 'workspace',
    share: SHARE_SCOPED,
    params: StatusGetParams,
    handler: async (params, context) => {
      const { runtime, pairedDeviceId, clientKind, clientCapabilities } = context
      // Why: a liveness probe needs only an answer; the full status is ~12 KB on every idle probe.
      if (params.probe === true) {
        return { runtimeId: runtime.getRuntimeId(), graphStatus: runtime.getGraphStatus() }
      }
      // A workspace teammate reads the host; other teammates get the scoped view.
      const teammate = workspaceTeammateOf(context)
      const share = teammate ? undefined : botShareScopedView(context)?.['status.get']
      const appVersion = process.env.ORCA_APP_VERSION ?? '0.0.0-dev'
      if (share) {
        return share({ ...runtime.getStatus(), appVersion })
      }
      // Bound friendly-name waiting below the CLI status timeout; slow lookup falls back to hostname, never host-down.
      // Hardware shares that bound; a slow first probe omits hostMachine until a later read.
      const [, hostMachine] = await Promise.all([
        runtime.machineNameReady(),
        readHostMachineWithin(MACHINE_NAME_PUBLISH_WAIT_MS),
        warmGitBashAvailabilityWithin(MACHINE_NAME_PUBLISH_WAIT_MS)
      ])
      const hostDescriptor = getPublishedHostDescriptor(runtime.getRuntimeId())
      return {
        ...runtime.getStatus(),
        ...(hostDescriptor ? { hostDescriptor } : {}),
        ...(hostMachine ? { hostMachine } : {}),
        ...(pairedDeviceId ? { pairedDeviceId } : {}),
        // A phone holding a desktop pairing link sees no chats; this tells it why.
        ...(sessionTabsHideAllAgentSessions(clientKind, clientCapabilities)
          ? { agentSessionsHidden: true }
          : {}),
        appVersion
      }
    }
  })
]
