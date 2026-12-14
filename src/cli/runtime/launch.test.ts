import type * as ChildProcess from 'node:child_process'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const spawnMock = vi.hoisted(() =>
  vi.fn((_command: string, _args: string[], _options: { env?: NodeJS.ProcessEnv }) => ({
    once: vi.fn(),
    unref: vi.fn()
  }))
)
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof ChildProcess>()),
  spawn: spawnMock
}))

import { launchLoomApp } from './launch'

describe('launchLoomApp', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    spawnMock.mockClear()
  })

  it('keeps the WSL bridge caller context out of the app and its terminals', () => {
    vi.stubEnv('LOOM_OPEN_COMMAND', '')
    vi.stubEnv('LOOM_APP_EXECUTABLE', '/opt/loom/loom')
    vi.stubEnv('LOOM_USER_DATA_PATH', '/tmp/loom-launch-test-profile')
    vi.stubEnv('LOOM_CLI_CWD', '/home/me/repo')
    vi.stubEnv('LOOM_CLI_WSL_DISTRO', 'Ubuntu')

    launchLoomApp()

    expect(spawnMock).toHaveBeenCalledTimes(1)
    const { env } = spawnMock.mock.calls[0][2]
    expect(env).not.toHaveProperty('LOOM_CLI_CWD')
    expect(env).not.toHaveProperty('LOOM_CLI_WSL_DISTRO')
    expect(env?.LOOM_USER_DATA_PATH).toBe(resolve('/tmp/loom-launch-test-profile'))
  })
})
