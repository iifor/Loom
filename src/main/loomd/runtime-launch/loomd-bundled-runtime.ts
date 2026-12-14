import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { constants } from 'node:os'
import { spawnProcess } from '@loom/process-host'
import { isBunCompiledExecutable, resolveLoomdInstallRoot } from '../host-runtime/loomd-app-paths'
import { LOOMD_EXIT_CONFIGURATION } from '../serve-startup/loomd-configuration-exit'
import {
  LOOMD_NODE_RUNTIME_MARKER_FILENAME,
  LOOMD_SERVER_TARGET_FILENAME,
  LOOMD_VERSION_FILENAME,
  loomdNodeRuntimeRelativePath
} from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import { loomdStandaloneExecutable } from '../../../shared/remote-runtime/loomd-distribution/loomd-standalone-executable'
import { NODE_RUNTIME_PIN, nodeRuntimeAsset } from '../../../shared/node-runtime/node-runtime-pin'

export class LoomdBundledRuntimeError extends Error {}
export const LOOMD_BUNDLED_LAUNCHER_ENV = 'LOOM_BUNDLED_LAUNCHER_CHANNEL'

/** Null for unpackaged entries; reject torn/foreign runtime references in packaged slots. */
export function resolveBundledLoomdRuntime(directory: string): string | null {
  const markerPath = join(directory, LOOMD_NODE_RUNTIME_MARKER_FILENAME)
  const targetPath = join(directory, LOOMD_SERVER_TARGET_FILENAME)
  const hasMarker = existsSync(markerPath)
  const hasTarget = existsSync(targetPath)
  if (!hasMarker && isBunCompiledExecutable()) {
    return join(directory, loomdStandaloneExecutable(process.platform))
  }
  if (!hasMarker && !hasTarget) {
    if (!existsSync(join(directory, LOOMD_VERSION_FILENAME))) {
      return null
    }
  }
  if (!hasTarget) {
    throw new LoomdBundledRuntimeError('The bundled Loom runtime target is missing')
  }
  if (!hasMarker) {
    throw new LoomdBundledRuntimeError('The bundled Loom runtime reference is missing')
  }
  const target = readFileSync(targetPath, 'utf8').trim()
  // Compat targets use the same Node version built for older glibc.
  const asset = nodeRuntimeAsset(target)
  if (!asset) {
    throw new LoomdBundledRuntimeError(`The bundled Loom runtime target is invalid: ${target}`)
  }
  const executableSha256 = readFileSync(markerPath, 'utf8').trim()
  // Validate the exact runtime pin: this marker becomes a path segment.
  if (executableSha256 !== asset.executableSha256) {
    throw new LoomdBundledRuntimeError(
      `The bundled Loom runtime reference does not name Node ${NODE_RUNTIME_PIN.version}`
    )
  }
  const runtime = join(directory, ...loomdNodeRuntimeRelativePath(target, executableSha256))
  if (!existsSync(runtime)) {
    throw new LoomdBundledRuntimeError('The bundled Loom runtime is missing')
  }
  return runtime
}

export function resolveBundledLoomdSlot(script = process.argv[1]): string {
  return resolveLoomdInstallRoot(
    isBunCompiledExecutable(script) ? script : script && realpathSync(script)
  )
}

export function isRunningAsBundledLoomdRuntime(directory: string): boolean {
  const runtime = resolveBundledLoomdRuntime(directory)
  return runtime !== null && realpathSync(process.execPath) === realpathSync(runtime)
}

/** Reject substituted runtimes before opening profile state. */
export function assertLoomdServerRuntime(): void {
  if (isBunCompiledExecutable()) {
    return
  }
  if (Number(process.versions.node.split('.')[0]) < 24) {
    throw new LoomdBundledRuntimeError('The Loom server requires Node.js 24 or newer')
  }
  const directory = resolveBundledLoomdSlot()
  const runtime = resolveBundledLoomdRuntime(directory)
  if (runtime && !isRunningAsBundledLoomdRuntime(directory)) {
    throw new LoomdBundledRuntimeError('Start the Loom server with its bundled Node.js runtime')
  }
  if (runtime && process.versions.node !== NODE_RUNTIME_PIN.version) {
    throw new LoomdBundledRuntimeError(
      `The bundled Loom runtime must be Node ${NODE_RUNTIME_PIN.version}`
    )
  }
}

/** Hand old service commands to pinned Node before they can open profile state. */
export function handoffToBundledLoomd(): boolean {
  const script = process.argv[1]
  if (!script) {
    return false
  }
  const entry = realpathSync(script)
  const runtime = resolveBundledLoomdRuntime(dirname(entry))
  if (!runtime) {
    return false
  }
  if (realpathSync(process.execPath) === realpathSync(runtime)) {
    if (process.versions.node !== NODE_RUNTIME_PIN.version) {
      throw new LoomdBundledRuntimeError(
        `The bundled Loom runtime must be Node ${NODE_RUNTIME_PIN.version}`
      )
    }
    return false
  }
  const child = spawnProcess({
    program: runtime,
    args: [entry, ...process.argv.slice(2)],
    env: { ...process.env, [LOOMD_BUNDLED_LAUNCHER_ENV]: '1' },
    // Detach so Windows child jobs cannot kill the runtime before launcher-disconnect cleanup.
    detached: true,
    stdio: ['inherit', 'inherit', 'inherit', 'ipc']
  })
  // Node resets nohup; stop through INT/TERM or owner loss instead.
  const ignoreHangup = (): void => {}
  if (process.platform !== 'win32') {
    process.on('SIGHUP', ignoreHangup)
  }
  const forwards = (['SIGINT', 'SIGTERM'] as const).map((signal) => {
    const forward = (): void => {
      if (process.platform === 'win32') {
        // Detached Windows children have their own console; disconnect allows durable shutdown.
        if (child.connected) {
          child.disconnect()
        }
      } else {
        child.kill(signal)
      }
    }
    process.on(signal, forward)
    return { signal, forward }
  })
  const cleanup = (): void => {
    process.off('SIGHUP', ignoreHangup)
    for (const { signal, forward } of forwards) {
      process.off(signal, forward)
    }
  }
  child.once('error', (error) => {
    cleanup()
    console.error('loomd: could not start the bundled runtime:', error.message)
    process.exit(LOOMD_EXIT_CONFIGURATION)
  })
  child.once('exit', (code, signal) => {
    cleanup()
    if (signal && process.platform !== 'win32') {
      process.kill(process.pid, signal)
      return
    }
    process.exit(code ?? (signal ? 128 + constants.signals[signal] : 1))
  })
  return true
}
