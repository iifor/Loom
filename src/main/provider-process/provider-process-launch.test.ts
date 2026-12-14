import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveProviderChildEnv } from './provider-process-launch'

describe('resolveProviderChildEnv', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // zsh honors exported ARGV0, so agent tool shells ran host commands as `loom-ide` (#49649).
  it('keeps the AppImage runtime out of Linux provider children', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    const env = resolveProviderChildEnv(
      {
        env: {
          PATH: '/home/u/.config/loom/linux-loom-cli-shim:/tmp/.mount_loomX/usr/bin:/usr/bin',
          LOOM_CLI_COMMAND: '/home/u/.config/loom/linux-loom-cli-shim/loom'
        }
      },
      {
        APPIMAGE: '/home/u/Loom.AppImage',
        APPDIR: '/tmp/.mount_loomX',
        ARGV0: 'loom-ide',
        OWD: '/home/u',
        LD_LIBRARY_PATH: '/tmp/.mount_loomX/usr/lib',
        PATH: '/usr/bin',
        HOME: '/home/u'
      }
    )

    expect(env).toEqual({
      PATH: '/home/u/.config/loom/linux-loom-cli-shim:/usr/bin',
      LOOM_CLI_COMMAND: '/home/u/.config/loom/linux-loom-cli-shim/loom',
      HOME: '/home/u'
    })
  })

  it('replaces differently-cased inherited Windows aliases', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const env = resolveProviderChildEnv(
      {
        env: {
          Path: 'C:\\Users\\u\\AppData\\Roaming\\Loom\\cli;C:\\Windows\\System32',
          AGY_CLI_DISABLE_AUTO_UPDATE: 'true'
        },
        envToDelete: ['LOOM_PANE_KEY', 'agy_cli_disable_auto_update']
      },
      {
        PATH: 'C:\\minimal\\bin',
        SYSTEMROOT: 'C:\\Windows',
        loom_pane_key: 'stale',
        agy_cli_disable_auto_update: 'false'
      }
    )

    expect(env).toEqual({
      Path: 'C:\\Users\\u\\AppData\\Roaming\\Loom\\cli;C:\\Windows\\System32',
      SYSTEMROOT: 'C:\\Windows',
      AGY_CLI_DISABLE_AUTO_UPDATE: 'true'
    })
  })
})
