import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { LOOMD_SERVER_ENTRY_FILENAME } from '../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import {
  assertLoomdServerRuntime,
  handoffToBundledLoomd
} from './runtime-launch/loomd-bundled-runtime'
import { LOOMD_EXIT_CONFIGURATION } from './serve-startup/loomd-configuration-exit'
import { enableManagedLoomdCompileCache } from './runtime-launch/loomd-compile-cache'

declare const LOOMD_SERVER_SHA256: string

let loadServer: (() => void) | undefined

try {
  if (!handoffToBundledLoomd()) {
    assertLoomdServerRuntime()
    const entry = realpathSync(process.argv[1] ?? __filename)
    const server = join(dirname(entry), LOOMD_SERVER_ENTRY_FILENAME)
    if (createHash('sha256').update(readFileSync(server)).digest('hex') !== LOOMD_SERVER_SHA256) {
      throw new Error('The Loom server does not match its launcher')
    }
    loadServer = () => {
      enableManagedLoomdCompileCache(dirname(entry))
      createRequire(entry)(server)
    }
  }
} catch (error) {
  console.error('loomd: failed to launch:', error)
  process.exit(LOOMD_EXIT_CONFIGURATION)
}

loadServer?.()
