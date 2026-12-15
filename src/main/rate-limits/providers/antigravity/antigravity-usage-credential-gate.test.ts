import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { fetchAntigravityRateLimits } from './antigravity-usage-fetcher'

vi.mock('../../../antigravity/native-file-credentials', () => ({
  antigravityUsesFileStoreAsync: vi.fn(async () => false)
}))

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

it.skipIf(process.platform === 'win32')(
  'terminates a real slow host credential subprocess immediately when the fetch AbortSignal fires',
  async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    const root = await mkdtemp(path.join(tmpdir(), 'agy-host-abort-'))
    const originalPath = process.env.PATH
    try {
      const binDir = path.join(root, 'bin')
      const markerFile = path.join(root, 'gdbus-started')
      const gdbusPath = path.join(binDir, 'gdbus')
      await mkdir(binDir, { recursive: true })
      await writeFile(
        gdbusPath,
        `#!/bin/sh\nprintf started > "${markerFile}"\nexec sleep 30\n`,
        'utf8'
      )
      await chmod(gdbusPath, 0o755)
      process.env.PATH = `${binDir}:${originalPath ?? ''}`

      const controller = new AbortController()
      const pending = fetchAntigravityRateLimits({
        platform: 'linux',
        signal: controller.signal,
        now: () => 1_700_000_000_000,
        resolveEnvironment: async () => ({
          PATH: process.env.PATH ?? binDir,
          HOME: root,
          DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus'
        }),
        resolveCommand: async () => '/usr/local/bin/agy',
        runCommand: async () => {
          throw new Error('agy should not be spawned after abort')
        }
      })

      try {
        await vi.waitFor(() => stat(markerFile), { timeout: 5000 })
      } finally {
        controller.abort()
      }

      const limits = await pending
      expect(limits.status).toBe('unavailable')
      expect(limits.usageMetadata?.failureKind).toBe('usage-unavailable')
      expect(limits.error).toBe('Antigravity usage refresh was cancelled.')
    } finally {
      if (originalPath === undefined) {
        delete process.env.PATH
      } else {
        process.env.PATH = originalPath
      }
      await rm(root, { recursive: true, force: true })
    }
  }
)
