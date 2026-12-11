import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { useVouchingSocketOwnerHelper } from '../../browser/network/tunnels/darwin-socket-owner-helper.test-fixture'
import { readPairedServerSavedPortForwards } from '../../../shared/remote-runtime/host-catalog/paired-server-saved-port-forwards'
import {
  addPairedPortForward,
  closeAllPairedPortForwards,
  ensurePairedPortForward
} from './paired-port-forwards'
import { FINGERPRINT, configure, freePort } from './paired-port-forward-store.test-fixture'

describe('saved paired forward sources', () => {
  let restoreOwnerHelper = async (): Promise<void> => {}
  beforeAll(async () => {
    restoreOwnerHelper = (await useVouchingSocketOwnerHelper()).restore
  })
  afterAll(() => restoreOwnerHelper())
  afterEach(async () => {
    await closeAllPairedPortForwards()
  })

  it('records who made each saved forward, and reads an unknown source as unknown', async () => {
    const [linkPort, manualPort] = await Promise.all([freePort(), freePort()])
    const store = configure([])
    const { entry } = await ensurePairedPortForward({
      environmentId: 'env-1',
      remotePort: linkPort
    })
    await addPairedPortForward({
      environmentId: 'env-1',
      localPort: manualPort,
      remoteHost: 'localhost',
      remotePort: 8080
    })

    expect(store.forwards().map((forward) => [forward.localPort, forward.source])).toEqual([
      [entry.localPort, 'link'],
      [manualPort, 'manual']
    ])
    const future = readPairedServerSavedPortForwards({
      hostKeyFingerprint: FINGERPRINT,
      forwards: [{ localPort: 1, remoteHost: 'localhost', remotePort: 2, source: 'agent' }]
    })
    expect(future?.forwards).toEqual([{ localPort: 1, remoteHost: 'localhost', remotePort: 2 }])
  })
})
