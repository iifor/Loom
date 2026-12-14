import {
  provenLiveDaemonVersion,
  pruneManagedLoomdVersions,
  type ManagedLoomdPruneArgs
} from '../../managed-server/lifecycle/loomd-managed-version-gc'

// Only activating another version or a daemon change makes a dir stale; until then a clean GC stays clean.
// A distro shared with another Loom, or a rolled-back activation, can leave a stale dir until the next launch.
const cleanHosts = new Set<string>()

/** Skips version GC on reconnects (distro restarts) after one left nothing behind under the same pins. */
export async function pruneWslLoomdVersionsUntilClean(
  environmentId: string,
  args: ManagedLoomdPruneArgs,
  prune: (args: ManagedLoomdPruneArgs) => Promise<boolean> = pruneManagedLoomdVersions
): Promise<void> {
  const key = JSON.stringify([
    environmentId,
    args.slot.remoteHome,
    args.activeVersion,
    provenLiveDaemonVersion(args.readiness) ?? null
  ])
  if (cleanHosts.has(key)) {
    return
  }
  if (await prune(args)) {
    cleanHosts.add(key)
  }
}
