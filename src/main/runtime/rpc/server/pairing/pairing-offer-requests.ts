/** Pairing offers requested by this host's owner: the desktop's Settings and `loom pair` mint the same offers. */
import type { PairingAdminRpcContext } from '../../core'
import type { DesktopPairingNotification } from '../../../../../shared/remote-runtime/pairing/desktop-pairing-notification'
import type {
  PairingCreateOfferParams,
  PairingCreateOfferResult
} from '../../../../../shared/remote-runtime/pairing/pairing-create-offer-contract'
import { classifyRemotePairingHostname } from '../../../../../shared/remote-runtime/pairing/remote-pairing-address'
import type { RuntimePairingReach } from '../../../../../shared/remote-runtime/pairing/runtime-pairing-reach'
import { NETWORK_EXPOSURE_FAILED_GUIDANCE } from './network/network-exposure-guidance'
import { resolveAdvertisedPairingHostname } from './network/pairing-endpoint'
import {
  getDefaultPairingAddress,
  pinnedListenerAddress,
  type DefaultRouteInterfaceLookup
} from './network/pairing-network-interfaces'
import type { RuntimeDeviceGrant } from '../../callers/rpc-method-permission'
import type { RuntimeRpcPairing } from '../runtime-rpc-pairing'
import { pairingUnavailable, type PairingOfferUnavailable } from '../runtime-rpc-pairing-types'
import { getWindowsDefaultRouteInterfaceNames } from './network/windows-default-route-interfaces'

export type PairingOfferServer = Pick<
  RuntimeRpcPairing,
  'getNetworkExposureBindHost' | 'ensureNetworkExposure' | 'createPairingOffer'
>

const NO_PAIRING_ADDRESS_GUIDANCE =
  'No reachable network address is available for pairing. Connect to Wi‑Fi or Tailscale, or pick an address manually.'

const LOOPBACK_PINNED_GUIDANCE =
  'This Loom listens only on loopback, so nothing can dial it directly. Give an address that forwards to it, such as a tunnel or SSH port-forward.'

function isLoopbackPinned(server: PairingOfferServer): boolean {
  return pinnedListenerAddress(server.getNetworkExposureBindHost()) === null
}

function noPairingAddress(server: PairingOfferServer): PairingOfferUnavailable {
  if (!isLoopbackPinned(server)) {
    return pairingUnavailable('invalid_advertised_endpoint', NO_PAIRING_ADDRESS_GUIDANCE)
  }
  return pairingUnavailable('invalid_advertised_endpoint', LOOPBACK_PINNED_GUIDANCE)
}

// Only explicit this-computer intent plus a loopback address avoids widening; custom tunnel endpoints still need remote reach.
function servesThisComputerOnly(reach: RuntimePairingReach | undefined, address: string): boolean {
  if (reach !== 'this-computer') {
    return false
  }
  const hostname = resolveAdvertisedPairingHostname(address)
  return hostname !== null && classifyRemotePairingHostname(hostname) === 'loopback'
}

async function pairingAddress(
  server: PairingOfferServer,
  address: string | undefined,
  lookup: DefaultRouteInterfaceLookup
): Promise<string | null> {
  // Explicit interfaces support overlay networks unreachable through the default LAN candidate.
  return address ?? (await getDefaultPairingAddress(server.getNetworkExposureBindHost(), lookup))
}

export async function requestRuntimePairingOffer(
  server: PairingOfferServer,
  args: {
    address?: string
    rotate?: boolean
    reach?: RuntimePairingReach
    grants?: readonly RuntimeDeviceGrant[]
    offerTtlMs?: number
    createdByDeviceId?: string
  },
  lookup: DefaultRouteInterfaceLookup = getWindowsDefaultRouteInterfaceNames
): Promise<ReturnType<PairingOfferServer['createPairingOffer']>> {
  const ip = await pairingAddress(server, args.address, lookup)
  if (!ip) {
    return noPairingAddress(server)
  }
  // Widen before advertising remote reach; this-computer intent must not trigger the irreversible widening (STA-2370).
  const thisComputerOnly = servesThisComputerOnly(args.reach, ip)
  if (!thisComputerOnly) {
    try {
      await server.ensureNetworkExposure()
    } catch (error) {
      console.error(
        '[runtime] Network exposure failed while creating a runtime pairing offer:',
        error
      )
      return pairingUnavailable('network_exposure_failed', NETWORK_EXPOSURE_FAILED_GUIDANCE)
    }
  }
  return server.createPairingOffer({
    address: ip,
    rotate: args.rotate,
    name: `Runtime ${new Date().toLocaleDateString()}`,
    scope: 'runtime',
    // Persist local reach so local authentication cannot expose the next launch to the LAN.
    reach: thisComputerOnly ? 'this-computer' : 'network',
    grants: args.grants,
    offerTtlMs: args.offerTtlMs,
    createdByDeviceId: args.createdByDeviceId
  })
}

export async function createOwnerPairingOffer(
  server: PairingOfferServer,
  params: PairingCreateOfferParams,
  lookup?: DefaultRouteInterfaceLookup,
  createdByDeviceId?: string
): Promise<PairingCreateOfferResult> {
  const offer = await requestRuntimePairingOffer(
    server,
    {
      address: params.address,
      rotate: params.rotate,
      grants: params.grantDesktopControl ? ['desktop-control'] : [],
      createdByDeviceId
    },
    lookup
  )
  if (!offer.available) {
    return { available: false, reason: offer.reason, guidance: offer.guidance }
  }
  return {
    available: true,
    scope: 'runtime',
    pairingUrl: offer.pairingUrl,
    endpoint: offer.endpoint,
    deviceId: offer.deviceId,
    webClientUrl: offer.webClientUrl
  }
}

export function createOwnerPairingAdminContext(args: {
  server: PairingOfferServer
  listDevices: PairingAdminRpcContext['listDevices']
  revokeDevice: PairingAdminRpcContext['revokeDevice']
  setOriginClientInstance: (deviceId: string, clientInstanceId: string) => void
  onOfferCreated: (notification: DesktopPairingNotification) => void
}): PairingAdminRpcContext {
  return {
    listDevices: args.listDevices,
    revokeDevice: args.revokeDevice,
    create: async (params, createdByDeviceId, createdByClientInstanceId) => {
      const offer = await createOwnerPairingOffer(args.server, params, undefined, createdByDeviceId)
      if (offer.available) {
        if (createdByClientInstanceId) {
          args.setOriginClientInstance(offer.deviceId, createdByClientInstanceId)
        }
        args.onOfferCreated({
          kind: 'cli-offer-created',
          deviceId: offer.deviceId,
          scope: offer.scope,
          createdAt: Date.now()
        })
      }
      return offer
    }
  }
}
