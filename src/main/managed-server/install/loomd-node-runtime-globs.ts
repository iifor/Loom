import {
  LOOMD_NODE_RUNTIME_DIR_PREFIX,
  LOOMD_NODE_RUNTIME_POSIX_EXECUTABLE,
  LOOMD_RUNTIMES_DIRNAME
} from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import { LOOMD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/loomd-distribution/loomd-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { LOOMD_MACHINE_HOMES_DIRNAME } from '../host-state/loomd-machine-home'

/** POSIX shell glob words for loomd's pinned Node runtimes; machine homes may hold other architectures, so callers must self-test each match. */
export function loomdPosixNodeRuntimeGlobs(): [string, string] {
  const store = `${RELAY_REMOTE_DIR}/${LOOMD_RUNTIMES_DIRNAME}/${LOOMD_NODE_RUNTIME_DIR_PREFIX}`
  const executable = `/${LOOMD_NODE_RUNTIME_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${LOOMD_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(store)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(store)}*${quotePosixShell(executable)}`
  ]
}

/** POSIX shell glob words for installed standalone Bun `loomd` slots (used by stdio bridge when no Node store is present). */
export function loomdPosixStandaloneBinaryGlobs(): [string, string] {
  const base = `${RELAY_REMOTE_DIR}/`
  const executable = `/${LOOMD_STANDALONE_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${LOOMD_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(base)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(base)}*${quotePosixShell(executable)}`
  ]
}
