import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  resolveCompatibilityCliCommand,
  resolvePackagedWindowsCompatibilityCommand
} from './runtime-compatibility'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('resolvePackagedWindowsCompatibilityCommand', () => {
  it('accepts the packaged launcher path a shared tool process publishes', () => {
    vi.stubEnv('LOOM_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv(
      'LOOM_CLI_COMMAND',
      'C:\\Users\\alice\\AppData\\Local\\Programs\\loom\\resources\\bin\\loom.exe'
    )
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('loom')
  })

  it('accepts a POSIX loom-ide path', () => {
    vi.stubEnv('LOOM_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('LOOM_CLI_COMMAND', '/opt/stably-loom/loom-ide')
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('loom-ide')
  })

  it('accepts mixed-case Windows executable basenames', () => {
    vi.stubEnv('LOOM_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('LOOM_CLI_COMMAND', 'C:\\Program Files\\Loom\\resources\\bin\\Loom.exe')
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('loom')
  })

  it('still refuses anything that is not the Loom launcher', () => {
    vi.stubEnv('LOOM_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('LOOM_CLI_COMMAND', 'C:\\Tools\\loom-dev.exe')
    expect(() => resolvePackagedWindowsCompatibilityCommand()).toThrow(
      'did not provide a valid resume command'
    )
  })
})

describe('resolveCompatibilityCliCommand', () => {
  it('names a dev launcher path as loom-dev', () => {
    vi.stubEnv('LOOM_CLI_COMMAND', '/home/alice/loom/out/loom-dev')
    expect(resolveCompatibilityCliCommand()).toBe('loom-dev')
  })
})
