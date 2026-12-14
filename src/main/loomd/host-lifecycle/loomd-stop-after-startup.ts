import { abortLoomdCandidateCommit } from './loomd-supervisor-channel'

/**
 * The stop a shutdown signal runs. RPC serves before startup resolves, so an update a client
 * started in that window is cancelled here, not only by the runtime cleanup that startup gates.
 */
export async function stopLoomdAfterStartup(
  startup: Promise<{ stop: () => Promise<void> }>
): Promise<void> {
  // An uncommitted candidate would otherwise hold startup, and so this stop, until the deadline.
  abortLoomdCandidateCommit('stop requested')
  await (await startup).stop()
}
