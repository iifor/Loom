import { copyFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { runProcessSync } from '@loom/process-host'
import { LOOMD_WINDOWS_SECURITY_FILENAME } from '../../../../src/shared/remote-runtime/loomd-distribution/loomd-artifacts.ts'
import { windowsSecurityAddonOutput } from '../../native-build/windows/build-windows-security-addon.mjs'

const { PE_MACHINE, describePeMachine, readPeMachine } = createRequire(import.meta.url)(
  '../../native-build/windows/windows-pe-machine.cjs'
)

// ACL addon is required: missing it makes loomd’s data-root privacy check fail closed before Windows startup.
export function stageLoomdWindowsSecurity(
  root,
  outputDir,
  target,
  host = { platform: process.platform },
  compile = compileLoomdWindowsSecurity,
  options = {}
) {
  if (!target.startsWith('win32-')) {
    return
  }
  const arch = target.slice('win32-'.length)
  const source = windowsSecurityAddonOutput(root, arch)
  if (!existsSync(source)) {
    if (host.platform !== 'win32') {
      throw new Error(
        `Loomd ${target} requires the Windows security addon. On Windows, run: ` +
          `node config/scripts/native-build/windows/build-windows-security-addon.mjs --arch=${arch}`
      )
    }
    compile(root, arch, options)
  }
  const machine = readPeMachine(source)
  if (machine !== PE_MACHINE[arch]) {
    throw new Error(`Loomd ${target} Windows security addon has ${describePeMachine(machine)}`)
  }
  copyFileSync(source, join(outputDir, LOOMD_WINDOWS_SECURITY_FILENAME))
}

function compileLoomdWindowsSecurity(
  root,
  arch,
  { enabled = false, runtimePath, run = runProcessSync } = {}
) {
  const result = run({
    program: process.execPath,
    args: [
      join(root, 'config/scripts/native-build/windows/build-windows-security-addon.mjs'),
      `--arch=${arch}`,
      ...(enabled && runtimePath
        ? ['--reuse-prepared-runtime', `--node-runtime=${runtimePath}`]
        : [])
    ],
    cwd: root,
    stdio: 'inherit',
    timeoutMs: null
  })
  if (result.code !== 0) {
    throw new Error(`Windows security addon build for ${arch} failed with exit ${result.code}`)
  }
}
