// Stage pinned Node and a content-addressed host script so Windows operations share verified bytes without replacing running clients' code.
import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { ensureRemoteLoomdNodeRuntime } from '../install/loomd-remote-node-runtime'
import {
  installLoomdWindowsHostScript,
  loomdRemoteBaseDir
} from '../install/loomd-remote-windows-node'
import { materializeNodeRuntimeArchive } from '../../node-runtime/pinned-runtime-materializer'
import type { LoomdHostTransport } from '../install/loomd-host-transport'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

export async function prepareWindowsLoomdHost(options: {
  conn: LoomdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  serverTarget: NodeRuntimeTarget
  signal?: AbortSignal
}): Promise<void> {
  const baseDir = loomdRemoteBaseDir(options.host, options.remoteHome)
  await ensureRemoteLoomdNodeRuntime({
    conn: options.conn,
    host: options.host,
    // The runtime store is a sibling of slots; only this synthetic slot's parent is used.
    slotDir: joinRemotePath(options.host, baseDir, 'loomd-host'),
    target: options.serverTarget,
    archivePath: () =>
      materializeNodeRuntimeArchive(
        options.serverTarget,
        join(getAppEnvironment().getPath('userData'), 'loomd-artifacts'),
        { signal: options.signal }
      ),
    signal: options.signal
  })
  await installLoomdWindowsHostScript(options, baseDir)
}
