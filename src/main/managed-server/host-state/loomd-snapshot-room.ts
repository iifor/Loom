/** Check snapshot room before stopping a serving incumbent (#30491). */
import { loomdRemoteBaseDir } from '../install/loomd-remote-windows-node'
import { execLoomdRemoteOr } from '../install/loomd-remote-runtime-control'
import {
  LOOMD_STATE_SNAPSHOT_DIR,
  type LoomdActivationRecord
} from '../activation/loomd-activation-record'
import {
  loomdSnapshotShortfallKb,
  loomdSnapshotShortfallMessage,
  loomdSnapshotSpaceCommand,
  parseLoomdSnapshotSpace
} from './loomd-state-snapshot-space'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import type { LoomdSlotOptions } from '../activation/loomd-recovery-slot'

export const LOOMD_SNAPSHOT_SPACE_INSUFFICIENT_CODE = 'loomd_snapshot_space_insufficient'

export function loomdSnapshotsRoot(options: Pick<LoomdSlotOptions, 'host' | 'remoteHome'>): string {
  return joinRemotePath(
    options.host,
    loomdRemoteBaseDir(options.host, options.remoteHome),
    LOOMD_STATE_SNAPSHOT_DIR
  )
}

/** Unknown room proceeds to authoritative capture; return a refusal only for proven insufficient space. */
export async function loomdSnapshotRoomRefusal(
  options: LoomdSlotOptions,
  record: LoomdActivationRecord,
  fullVersion: string
): Promise<string | null> {
  const baseDir = loomdRemoteBaseDir(options.host, options.remoteHome)
  const command = loomdSnapshotSpaceCommand(
    options.host,
    options.userDataDir,
    loomdSnapshotsRoot(options),
    baseDir,
    record.snapshot ? [record.snapshot.dirName] : []
  )
  if (!command) {
    return null
  }
  const space = parseLoomdSnapshotSpace(await measureRoom(options, command))
  const shortfall = loomdSnapshotShortfallKb(space)
  return space && shortfall !== null
    ? loomdSnapshotShortfallMessage(space, shortfall, {
        userDataDir: options.userDataDir,
        baseDir,
        fullVersion,
        active: record.active
      })
    : null
}

async function measureRoom(options: LoomdSlotOptions, command: string): Promise<string> {
  try {
    return await execLoomdRemoteOr(options, command)
  } catch (error) {
    // Unconfirmed read-only cleanup leaves room unknown; capture decides, unless caller cancelled.
    if (isUnconfirmedSshCommandTermination(error) && !options.signal?.aborted) {
      return ''
    }
    throw error
  }
}
