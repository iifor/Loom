import { describe, expect, it, vi } from 'vitest'
import type { LoomdTerminalCensus } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import type { LoomdHostTransport } from '../../managed-server/install/loomd-host-transport'
import { WslLoomdConnectionManager } from './wsl-loomd-connection'
import type { WslLoomdConnectionStatus } from './wsl-loomd-connection-status'
import { wslLoomdDeferredUpdate } from './wsl-loomd-update-admission'

// A dead incumbent with a live attachable daemon (#52171 QA variant 3), as its census reads it.
const stopped: LoomdTerminalCensus = {
  liveSessions: null,
  startedSinceActivation: null,
  daemonProtocolVersion: null,
  inProcessSessions: 0,
  incumbentStopped: true
}

// The deploy's deferral reaches the row as a failed connect's status; every row hint must survive.
describe('a stopped-server deferral on a plain connect', () => {
  it('publishes incumbentStopped and the incumbent pin to the host row', async () => {
    const deferredUpdate = await wslLoomdDeferredUpdate(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the slot is read only for a policy refusal.
      {} as never,
      {
        code: 'loomd_update_terminal_census_unavailable',
        reason: 'loomd v1 is not running and could not be started',
        fullVersion: 'v2',
        forceable: true
      },
      '1.0.0',
      { version: 'v1', census: stopped }
    )
    const published: WslLoomdConnectionStatus[] = []
    const manager = new WslLoomdConnectionManager({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stubbed deploy never uses the transport.
      createTransport: () => ({}) as LoomdHostTransport,
      deployAndLaunch: async (distro) => ({ outcome: 'deferred', distro, ...deferredUpdate }),
      onChange: vi.fn((_distro, _connection, status: WslLoomdConnectionStatus) => {
        published.push(status)
      })
    })
    await expect(manager.ensure('Ubuntu')).rejects.toThrow()
    const failed = published.find((status) => status.state === 'failed')
    expect(failed?.state === 'failed' ? failed.deferredUpdate : undefined).toMatchObject({
      code: 'loomd_update_terminal_census_unavailable',
      forceable: true,
      incumbentVersion: 'v1',
      incumbentStopped: true
    })
  })
})
