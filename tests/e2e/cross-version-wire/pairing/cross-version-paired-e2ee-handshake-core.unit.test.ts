import nacl from 'tweetnacl'
import { describe, expect, it, vi } from 'vitest'
import { E2EEChannel as CurrentChannel } from '../../../../src/main/runtime/rpc/mobile/e2ee/e2ee-channel'
import { createPairedE2EEClientHandshake } from '../../../../src/shared/remote-runtime/e2ee/paired-e2ee-client-handshake'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../../src/shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import { remoteRuntimeClientCapabilities } from '../../../../src/shared/remote-runtime/remote-runtime-client-capabilities'
type ChannelLike = {
  handleRawMessage(raw: string | Uint8Array): void
  onMessage(handler: (plaintext: string, reply: (response: string) => void) => void): void
  destroy(): void
}
type ChannelConstructor = new (ws: unknown, options: Record<string, unknown>) => ChannelLike
const CurrentChannelConstructor =
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the current E2EEChannel accepts the fake socket and the superset resolver below.
  CurrentChannel as unknown as ChannelConstructor
const host = nacl.box.keyPair()
const hostPublicKeyB64 = Buffer.from(host.publicKey).toString('base64')
function hostChannel(Channel: ChannelConstructor) {
  const sent: (string | Uint8Array)[] = []
  const ws = {
    OPEN: 1,
    readyState: 1,
    bufferedAmount: 0,
    send: vi.fn((data: string | Uint8Array) => sent.push(data)),
    close: vi.fn()
  }
  const onReady = vi.fn()
  const onError = vi.fn()
  const channel = new Channel(ws, {
    serverSecretKey: host.secretKey,
    resolveAuthenticatedDevice: (token: string) =>
      token === 'device-token'
        ? {
            deviceId: 'device-1',
            deviceToken: token,
            scope: 'runtime',
            clientId: 'device-1',
            callerFingerprint: 'fingerprint',
            credentialRevision: 0
          }
        : null,
    onReady,
    onError
  })
  channel.onMessage((plaintext, reply) => {
    const request: unknown = JSON.parse(plaintext)
    const id = request && typeof request === 'object' && 'id' in request ? request.id : null
    reply(JSON.stringify({ id, ok: true, result: { echoed: true } }))
  })
  return { channel, sent, onReady, onError }
}

async function coreClientRoundTrip(
  Channel: ChannelConstructor,
  framing: 'legacy' | 'v2'
): Promise<void> {
  const { channel, sent, onReady, onError } = hostChannel(Channel)
  const handshake = createPairedE2EEClientHandshake({
    primitives: NODE_PAIRED_E2EE_PRIMITIVES,
    hostPublicKeyB64,
    framing,
    transport: 'direct'
  })
  channel.handleRawMessage(handshake.helloText())
  expect(handshake.acceptReadyText(String(sent[0]))).toBe('accepted')
  channel.handleRawMessage(
    await handshake.sealAuth(
      { kind: 'token', deviceToken: 'device-token' },
      framing === 'legacy' ? { clientCapabilities: remoteRuntimeClientCapabilities() } : undefined
    )
  )
  expect(onError).not.toHaveBeenCalled()
  expect(onReady).toHaveBeenCalledOnce()
  const authenticated = handshake.channel.openText(String(sent[1]))
  expect(handshake.classifyAuthReply(authenticated!)).toEqual({
    kind: 'authenticated'
  })

  channel.handleRawMessage(
    handshake.channel.sealText(JSON.stringify({ id: 'r1', method: 'status.get' }))
  )
  expect(JSON.parse(handshake.channel.openText(String(sent[2]))!)).toEqual({
    id: 'r1',
    ok: true,
    result: { echoed: true }
  })
  channel.destroy()
}

describe('Loom paired E2EE handshake', () => {
  it('authenticates against this host with both framings', async () => {
    await coreClientRoundTrip(CurrentChannelConstructor, 'legacy')
    await coreClientRoundTrip(CurrentChannelConstructor, 'v2')
  })
})
