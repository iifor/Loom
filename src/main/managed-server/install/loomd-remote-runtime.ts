import {
  LOOMD_BUILD_TARGET_FILENAME,
  LOOMD_LAUNCHER_FILENAME,
  LOOMD_SERVER_ENTRY_FILENAME,
  LOOMD_NODE_RUNTIME_DIR_PREFIX,
  LOOMD_NODE_RUNTIME_MARKER_FILENAME,
  LOOMD_NODE_RUNTIME_POSIX_EXECUTABLE,
  LOOMD_RUNTIMES_DIRNAME,
  loomdBunRuntimeFilename
} from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import { LOOMD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/loomd-distribution/loomd-standalone-executable'
import { assertPosixLoomdHost } from './loomd-remote-host-support'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

// Assign the long slot path once to reduce command size on the wire.
function assignLoomdSlot(directory: string): string {
  return `loomd_slot=${quotePosixShell(directory.replace(/\/+$/, ''))}; `
}

// Rollback must still accept legacy single-entry slots; standalone binaries need no script entry.
export function selectLoomdSlotEntryCommand(host: RemoteHostPlatform, directory: string): string {
  assertPosixLoomdHost(host)
  const standalone = `"$loomd_slot"/${quotePosixShell(LOOMD_STANDALONE_POSIX_EXECUTABLE)}`
  const server = `"$loomd_slot"/${quotePosixShell(LOOMD_SERVER_ENTRY_FILENAME)}`
  const launcher = `"$loomd_slot"/${quotePosixShell(LOOMD_LAUNCHER_FILENAME)}`
  return (
    `${assignLoomdSlot(directory)}` +
    `if [ -x ${standalone} ]; then loomd_entry=; ` +
    `elif [ -f ${server} ]; then loomd_entry=${server}; else loomd_entry=${launcher}; fi`
  )
}

/** Set $loomd_runtime or exit 78; callers decide what an absent marker means. */
export function loomdNodeSlotRuntimeCommand(host: RemoteHostPlatform, directory: string): string {
  assertPosixLoomdHost(host)
  const nodeMarker = `"$loomd_slot"/${quotePosixShell(LOOMD_NODE_RUNTIME_MARKER_FILENAME)}`
  const nodeRuntimePrefix = `"\${loomd_slot%/*}"/${quotePosixShell(
    `${LOOMD_RUNTIMES_DIRNAME}/${LOOMD_NODE_RUNTIME_DIR_PREFIX}`
  )}`
  const nodeExecutable = quotePosixShell(`/${LOOMD_NODE_RUNTIME_POSIX_EXECUTABLE}`)
  return (
    `${assignLoomdSlot(directory)}loomd_node_sha=$(cat ${nodeMarker}) || exit 78; ` +
    // The digest becomes a path segment; reject non-SHA256 values.
    // Leading ( keeps the case pattern parseable inside command substitution.
    'case "$loomd_node_sha" in ("" | *[!0-9a-f]*) exit 78;; esac; ' +
    '[ "${#loomd_node_sha}" -eq 64 ] || exit 78; ' +
    `loomd_runtime=${nodeRuntimePrefix}"$loomd_node_sha"${nodeExecutable}; ` +
    '[ -x "$loomd_runtime" ] || exit 78; '
  )
}

/** Keeps address space small under RLIMIT_AS: undici's WASM memory otherwise reserves 4-9 GiB (#37538).
 * Caps any WASM memory in loomd at 64 MiB. Pinned Node only: older host Node rejects the flag. */
const LOOMD_PINNED_NODE_FLAGS = '--disable-wasm-trap-handler --wasm-max-mem-pages=1024'

/** Also sets $loomd_runtime_flags. Legacy host Node fallback must never hide an incomplete Node or Bun slot. */
export function selectLoomdSlotRuntimeCommand(
  host: RemoteHostPlatform,
  directory: string,
  legacyNodePath: string
): string {
  assertPosixLoomdHost(host)
  const standalone = quotePosixShell(
    joinRemotePath(host, directory, LOOMD_STANDALONE_POSIX_EXECUTABLE)
  )
  const nodeMarker = quotePosixShell(
    joinRemotePath(host, directory, LOOMD_NODE_RUNTIME_MARKER_FILENAME)
  )
  const runtime = quotePosixShell(joinRemotePath(host, directory, loomdBunRuntimeFilename(host.os)))
  const target = quotePosixShell(joinRemotePath(host, directory, LOOMD_BUILD_TARGET_FILENAME))
  return (
    // One compound command: launch chains it with && after cd.
    `if [ -x ${standalone} ]; then loomd_runtime=${standalone}; loomd_runtime_flags=; ` +
    `elif [ -e ${nodeMarker} ]; then ${loomdNodeSlotRuntimeCommand(host, directory)}` +
    `loomd_runtime_flags=${quotePosixShell(LOOMD_PINNED_NODE_FLAGS)}; ` +
    `elif [ -e ${target} ] || [ -e ${runtime} ]; then ` +
    `[ -x ${runtime} ] || exit 78; loomd_runtime=${runtime}; loomd_runtime_flags=; ` +
    `else loomd_runtime=${quotePosixShell(legacyNodePath)}; loomd_runtime_flags=; fi`
  )
}
