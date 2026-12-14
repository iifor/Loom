import { mintDeviceCredential } from './device-credential'
import { devicePrincipalOf } from './device-principal'
import { hashPairingToken } from './device-token-hash'
import type { DelegatedClient } from '../../../../../shared/remote-runtime/pairing/delegated-runtime-device-contract'
import type { DeviceEntry } from './device-entry'

export type DelegatedRuntimeDeviceEntry = DeviceEntry & {
  parentDeviceId: string
  clientKey: string
  token: string
}

/** Mobile and runtime children alike: only a desktop app's own top-level runtime pairing holds
 *  them, never a session-only browser key or a relayed child, so children never outlive or widen it. */
export function mayMintDelegatedDevices(
  parent: Pick<DeviceEntry, 'scope' | 'parentDeviceId' | 'ephemeral' | 'delegatedBrowser'>
) {
  return (
    parent.scope === 'runtime' &&
    parent.parentDeviceId === undefined &&
    parent.ephemeral !== true &&
    parent.delegatedBrowser !== true
  )
}

type DelegatedKind = 'runtime' | 'runtime-browser'

function wantedKindOf(client: DelegatedClient): DelegatedKind {
  return client.browser ? 'runtime-browser' : 'runtime'
}

function childKindOf(child: DeviceEntry): DelegatedKind | null {
  return child.scope !== 'runtime' ? null : child.delegatedBrowser ? 'runtime-browser' : 'runtime'
}

export function planDelegatedRuntimeDevices(
  devices: DeviceEntry[],
  parent: DeviceEntry,
  clients: readonly DelegatedClient[],
  // The parent installation that synced: several desktops can share one parent row.
  originClientInstanceId?: string,
  now = Date.now(),
  sessionTokens?: ReadonlyMap<string, string>
): { nextDevices: DeviceEntry[]; entries: DelegatedRuntimeDeviceEntry[] } {
  // A parent removed meanwhile (e.g. on disk) must not mint children nobody can revoke with it.
  // Only a desktop's own top-level runtime pairing mints: never a client, nor a delegated child.
  if (
    clients.some((client) => client.scope !== 'runtime') ||
    !mayMintDelegatedDevices(parent) ||
    !devices.some((device) => device.deviceId === parent.deviceId)
  ) {
    return { nextDevices: devices, entries: [] }
  }
  let nextDevices = devices
  const entries = clients.map((client) => {
    const kind = wantedKindOf(client)
    // A child of another scope or browser-ness under the same key is never changed in place.
    const existing = nextDevices.find(
      (device) =>
        device.parentDeviceId === parent.deviceId &&
        device.clientKey === client.clientKey &&
        childKindOf(device) === kind
    )
    if (existing) {
      const origin = originClientInstanceId ?? existing.originClientInstanceId
      const token = sessionTokens?.get(existing.deviceId) ?? existing.token
      if (
        token !== undefined &&
        existing.name === client.name &&
        existing.originClientInstanceId === origin
      ) {
        return { ...existing, token, parentDeviceId: parent.deviceId, clientKey: client.clientKey }
      }
      const nextToken = token ?? mintDeviceCredential().token
      const updated: DelegatedRuntimeDeviceEntry = {
        ...existing,
        parentDeviceId: parent.deviceId,
        clientKey: client.clientKey,
        name: client.name,
        ...(origin ? { originClientInstanceId: origin } : {}),
        token: nextToken,
        tokenHash: hashPairingToken(nextToken),
        // A row loaded without its session token has no plaintext to hand the client: mint it a new one,
        // pinning callerFingerprint so persisted orchestration ownership survives host restarts.
        ...(token === undefined
          ? {
              callerFingerprint: devicePrincipalOf(existing).callerFingerprint,
              credentialRevision: (existing.credentialRevision ?? 0) + 1
            }
          : {})
      }
      nextDevices = nextDevices.map((device) => (device === existing ? updated : device))
      return updated
    }
    const credential = mintDeviceCredential()
    const entry: DelegatedRuntimeDeviceEntry = {
      ...credential,
      tokenHash: hashPairingToken(credential.token),
      name: client.name,
      // A runtime child gets no grants: pairing-admin and desktop-control never reach it.
      scope: 'runtime',
      ...(kind === 'runtime-browser' ? { delegatedBrowser: true as const } : {}),
      pairedAt: now,
      // QR rotation targets lastSeenAt === 0; delegated children must never be pending offers.
      lastSeenAt: now,
      pairingReach: parent.pairingReach ?? 'network',
      parentDeviceId: parent.deviceId,
      clientKey: client.clientKey,
      ...(originClientInstanceId ? { originClientInstanceId } : {})
    }
    nextDevices = [...nextDevices, entry]
    return entry
  })
  return { nextDevices, entries }
}

/** The children a sync from `parentDeviceId` revokes: unwanted ones of the syncing installation under
 *  any row (a re-paired desktop must still cut clients its old row minted), plus unwanted unclaimed
 *  ones under this row. Another installation's clients on a shared row are never touched. */
export function droppedDelegatedClients(
  devices: readonly DeviceEntry[],
  parentDeviceId: string,
  clients: readonly DelegatedClient[],
  originClientInstanceId: string | undefined
): DeviceEntry[] {
  const wanted = new Map(clients.map((client) => [client.clientKey, wantedKindOf(client)]))
  return devices.filter((child) => {
    if (
      child.parentDeviceId === undefined ||
      (child.clientKey && wanted.get(child.clientKey) === childKindOf(child))
    ) {
      return false
    }
    const origin = child.originClientInstanceId
    return origin === undefined
      ? child.parentDeviceId === parentDeviceId
      : origin === originClientInstanceId
  })
}
