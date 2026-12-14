// The WSL host's side: a paired desktop/web client relayed through the Windows desktop is a
// delegated child of scope runtime under that desktop's own pairing, minted only by it, and gone
// with it.
import '../dispatch/testing/unused-default-rpc-methods.test-fixture'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LoomRuntimeService } from '../../loom-runtime'
import { callerScopeOf } from './pairing/device-principal'
import { droppedDelegatedClients } from './pairing/delegated-runtime-clients'
import { EPHEMERAL_DEVICE_IDLE_MS } from './pairing/ephemeral-device-rows'
import { LoomRuntimeRpcServer } from './runtime-rpc'

const wslLoomd = vi.hoisted(() => ({ is: true }))
vi.mock('./pairing/wsl-loomd-runtime-children', () => ({
  hostsRuntimeChildren: () => wslLoomd.is
}))
beforeEach(() => {
  wslLoomd.is = true
})

const client = {
  clientKey: 'laptop-on-windows',
  name: 'Laptop via Windows',
  scope: 'runtime' as const
}
const browser = { ...client, browser: true as const }

function wslHost() {
  const server = new LoomRuntimeRpcServer({
    runtime: new LoomRuntimeService(),
    methods: [],
    userDataPath: mkdtempSync(join(tmpdir(), 'delegated-runtime-devices-'))
  })
  server['loadPairingIdentity']()
  const registry = server['deviceRegistry']!
  const windows = registry.addDevice('Windows desktop', 'runtime')
  registry.updateLastSeen(windows.deviceId)
  const sync = (parentDeviceId: string, phones: (typeof client | typeof browser)[]) =>
    server['syncDelegatedRuntimeDevices'](parentDeviceId, phones)
  return { server, registry, windows, sync }
}

describe('a relayed desktop/web client on the WSL host', () => {
  it('is a runtime child of the desktop pairing, with none of its grants', () => {
    const { registry, windows, sync } = wslHost()
    const { devices } = sync(windows.deviceId, [client])
    const child = registry.getDevice(devices[0]!.deviceId)!
    expect(child).toMatchObject({
      scope: 'runtime',
      parentDeviceId: windows.deviceId
    })
    expect(registry.validateToken(devices[0]!.token)?.deviceId).toBe(child.deviceId)
    // No pairing-admin or desktop-control reaches it.
    expect(callerScopeOf(child)).toEqual({
      kind: 'runtime-paired',
      grants: []
    })
  })

  it('is never minted by a phone, nor by a runtime child', () => {
    const { server, registry, windows, sync } = wslHost()
    const ownPhone = registry.addDevice('Phone', 'mobile')
    expect(registry.upsertDelegatedRuntimeDevices(ownPhone, [client])).toEqual([])
    expect(() => sync(ownPhone.deviceId, [client])).toThrow('delegated_device_parent_unavailable')

    const [child] = sync(windows.deviceId, [client]).devices
    const childRow = registry.getDevice(child!.deviceId)!
    expect(registry.upsertDelegatedRuntimeDevices(childRow, [client])).toEqual([])
    expect(() => sync(childRow.deviceId, [client])).toThrow('delegated_device_parent_unavailable')
    // Its socket gets no sync context at all.
    expect(
      server['pairedDeviceContext'](childRow, undefined, undefined).delegatedRuntimeDevices
    ).toBeUndefined()
    expect(registry.listDevices().filter((d) => d.parentDeviceId === childRow.deviceId)).toEqual([])
  })

  it('is revoked with the desktop pairing that minted it', () => {
    const { server, registry, windows, sync } = wslHost()
    const [child] = sync(windows.deviceId, [client]).devices
    expect(registry.validateToken(child!.token)).not.toBeNull()

    expect(server.revokeRuntimeAccess(windows.deviceId)).toBe(true)

    expect(registry.getDevice(child!.deviceId)).toBeNull()
    expect(registry.validateToken(child!.token)).toBeNull()
  })

  it('is dropped once the desktop stops listing it, and never changes scope in place', () => {
    const { registry, windows, sync } = wslHost()
    const [child] = sync(windows.deviceId, [client]).devices
    // Revoked on the Windows desktop: its next sync omits the client.
    sync(windows.deviceId, [])
    expect(registry.getDevice(child!.deviceId)).toBeNull()

    // Switching to a browser session must not reuse the desktop credential.
    const [again] = sync(windows.deviceId, [client]).devices
    const [tab] = sync(windows.deviceId, [browser]).devices
    expect(tab!.deviceId).not.toBe(again!.deviceId)
    expect(registry.getDevice(again!.deviceId)).toBeNull()
    expect(registry.getDevice(tab!.deviceId)?.delegatedBrowser).toBe(true)
    expect(
      droppedDelegatedClients(registry.listDevices(), windows.deviceId, [client], undefined).map(
        (d) => d.deviceId
      )
    ).toEqual([tab!.deviceId])
  })

  it('is minted only by a loomd deployed in WSL; any other host drops it', () => {
    const { registry, windows, sync } = wslHost()
    const [child] = sync(windows.deviceId, [client]).devices
    wslLoomd.is = false
    const { devices } = sync(windows.deviceId, [client])
    expect(devices.map((device) => device.clientKey)).toEqual([])
    expect(registry.getDevice(child!.deviceId)).toBeNull()
  })

  it('is never minted by a session-only key or over a browser tab’s socket', () => {
    const { server, registry, windows, sync } = wslHost()
    const tab = registry.forkDeviceKey(
      windows.deviceId,
      Buffer.alloc(32, 2).toString('base64'),
      'Browser tab',
      { ephemeral: true }
    )
    expect(() => sync(tab.deviceId, [client])).toThrow('delegated_device_parent_unavailable')
    expect(registry.upsertDelegatedRuntimeDevices(tab, [client])).toEqual([])
    expect(server['pairedDeviceContext'](tab, undefined, undefined).delegatedRuntimeDevices).toBe(
      undefined
    )
    // The desktop's own row over a socket whose upgrade carried an Origin is a browser too.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate reads only the socket's transport.
    const browserSocket = { transport: { transport: 'direct', hasUpgradeOrigin: true } } as never
    expect(
      server['pairedDeviceContext'](windows, browserSocket, undefined).delegatedRuntimeDevices
    ).toBeUndefined()
    expect(
      server['pairedDeviceContext'](windows, undefined, undefined).delegatedRuntimeDevices
    ).toBeDefined()
    // Nothing hangs off the session-only key, so pruning it leaves no child behind.
    expect(registry.listDevices().filter((d) => d.parentDeviceId === tab.deviceId)).toEqual([])
    expect(
      registry.pruneIdleEphemeralDevices(tab.lastSeenAt + EPHEMERAL_DEVICE_IDLE_MS + 1, () => false)
    ).toEqual([tab.deviceId])
    expect(registry.listDevices().filter((d) => d.parentDeviceId !== undefined)).toEqual([])
  })
})
