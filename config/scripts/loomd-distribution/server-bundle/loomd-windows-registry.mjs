import { copyFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { runProcessSync } from '@loom/process-host'
import { LOOMD_WINDOWS_REGISTRY_FILENAME } from '../../../../src/shared/remote-runtime/loomd-distribution/loomd-artifacts.ts'
import { windowsRegistryAddonOutput } from '../../native-build/windows/build-windows-registry-addon.mjs'

const { PE_MACHINE, describePeMachine, readPeMachine } = createRequire(import.meta.url)(
  '../../native-build/windows/windows-pe-machine.cjs'
)

// Required: without it every registry read in loomd fails (WSL install check, managed policy, PATH).
export function stageLoomdWindowsRegistry(
  root,
  outputDir,
  target,
  host = { platform: process.platform },
  compile = compileLoomdWindowsRegistry
) {
  if (!target.startsWith('win32-')) {
    return
  }
  const arch = target.slice('win32-'.length)
  const source = windowsRegistryAddonOutput(root, arch)
  if (!existsSync(source)) {
    if (host.platform !== 'win32') {
      throw new Error(
        `Loomd ${target} requires the Windows registry addon. On Windows, run: ` +
          `node config/scripts/native-build/windows/build-windows-registry-addon.mjs --arch=${arch}`
      )
    }
    compile(root, arch)
  }
  const machine = readPeMachine(source)
  if (machine !== PE_MACHINE[arch]) {
    throw new Error(`Loomd ${target} Windows registry addon has ${describePeMachine(machine)}`)
  }
  copyFileSync(source, join(outputDir, LOOMD_WINDOWS_REGISTRY_FILENAME))
}

function compileLoomdWindowsRegistry(root, arch, run = runProcessSync) {
  const result = run({
    program: process.execPath,
    args: [
      join(root, 'config/scripts/native-build/windows/build-windows-registry-addon.mjs'),
      `--arch=${arch}`
    ],
    cwd: root,
    stdio: 'inherit',
    timeoutMs: null
  })
  if (result.code !== 0) {
    throw new Error(`Windows registry addon build for ${arch} failed with exit ${result.code}`)
  }
}
