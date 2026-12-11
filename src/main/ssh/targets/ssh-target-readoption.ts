import type {
  RemovedSshTargetTombstone,
  SshTarget
} from '../../../shared/remote-runtime/ssh/ssh-types'

export function buildRemovedSshTargetTombstone(
  target: SshTarget,
  removedAt: number
): RemovedSshTargetTombstone {
  return {
    oldTargetId: target.id,
    ...(target.configHost ? { configHost: target.configHost } : {}),
    host: target.host,
    port: target.port,
    username: target.username,
    label: target.label,
    removedAt
  }
}
