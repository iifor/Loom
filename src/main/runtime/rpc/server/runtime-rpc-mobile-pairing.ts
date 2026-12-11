import type { MobilePairingConnectionMode } from '../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'
import { withTestRelayInvite } from './pairing/runtime-relay-test-invite'
import { createOwnerPairingAdminContext } from './pairing/pairing-offer-requests'
import {
  createDelegatedPhoneServerOffer,
  createPairedDesktopMobileOffer,
  listPairedDesktopMobileDevices,
  revokePairedDesktopMobileDevice
} from './pairing/delegated-phone-server-offers'
import { mayMintDelegatedDevices } from './pairing/delegated-mobile-devices'
import type { AuthenticatedMobileSocket } from '../mobile/mobile-socket-wiring'
import type { DeviceEntry } from './pairing/device-entry'
import type { RuntimePairingReach } from '../../../../shared/remote-runtime/pairing/runtime-pairing-reach'
import type { PairingAdminRpcContext, RpcContext } from '../core'
import { RuntimeRpcBotShareOffers } from './runtime-rpc-bot-share-offers'
import { withTimeout } from '../../../../shared/concurrency/promise-timeout-fallback'
import { pairingUnavailable, type MobilePairingOffer } from './runtime-rpc-pairing-types'

// How long an automatic mint waits for an on-demand Relay install before reporting it missing.
const RELAY_PROVIDER_INSTALL_WAIT_MS = 15_000

export class RuntimeRpcMobilePairing extends RuntimeRpcBotShareOffers {
  protected override ownerPairingAdmin(): PairingAdminRpcContext {
    return createOwnerPairingAdminContext({
      server: this,
      listDevices: () => this.listPairingDevices(),
      revokeDevice: (deviceId) => this.revokePairingDevice(deviceId),
      setOriginClientInstance: (deviceId, id) =>
        this.deviceRegistry?.setOriginClientInstance(deviceId, id),
      onOfferCreated: (notification) => this.emitDesktopPairingNotification(notification)
    })
  }

  protected override delegatedPhoneServerOffers(
    device: DeviceEntry
  ): RpcContext['delegatedPhoneServerOffers'] {
    // Only a phone a paired desktop relays here; its own pairings chain to that row.
    if (device.scope !== 'mobile' || !device.parentDeviceId) {
      return undefined
    }
    return { create: (params) => createDelegatedPhoneServerOffer(this, device, params) }
  }

  protected override pairedDesktopMobileOffers(
    device: DeviceEntry,
    authenticatedSocket: AuthenticatedMobileSocket | undefined
  ): RpcContext['pairedDesktopMobileOffers'] {
    // A top-level runtime pairing, a browser's included: the phone's scope is narrower than the
    // caller's and goes when the caller is revoked. Never a phone, session-only key or relayed child.
    if (!mayMintDelegatedDevices(device)) {
      return undefined
    }
    const originClientInstanceId = authenticatedSocket
      ? this.declaredDesktopClients.instanceOf(authenticatedSocket.connectionId)
      : undefined
    return {
      create: (params) =>
        createPairedDesktopMobileOffer(this, device, params, undefined, originClientInstanceId),
      listMobile: () => listPairedDesktopMobileDevices(this.readPairingDevices(), device.deviceId),
      revokeMobile: (deviceId) =>
        revokePairedDesktopMobileDevice(this.readPairingDevices(), device.deviceId, deviceId, (d) =>
          this.revokeDeviceEntry(d)
        )
    }
  }

  async createMobilePairingOffer(_args: {
    address?: string | null
    connectionMode?: MobilePairingConnectionMode
    name?: string
    rotate?: boolean
    offerTtlMs?: number
    createdByDeviceId?: string
    reach?: RuntimePairingReach
    // 'as-bound': advertise only what the listener answers now and never widen it.
    exposure?: 'widen' | 'as-bound'
  }): Promise<MobilePairingOffer> {
    return pairingUnavailable('websocket_unavailable', 'Phone pairing is unavailable in Loom.')
  }

  /** Test-only, dev builds (runtime-relay-endpoint.ts): a paired-desktop offer with a Relay invite. */
  withTestRelayInvite<T extends { pairingUrl: string; deviceId: string }>(offer: T) {
    return withTestRelayInvite(offer, {
      provider: async () => {
        const install = this.mobileRelayPairingProviderInstaller
        if (!this.mobileRelayPairingProvider && install) {
          await withTimeout(install(), RELAY_PROVIDER_INSTALL_WAIT_MS, undefined)
        }
        return this.mobileRelayPairingProvider
      },
      bind: (deviceId, binding) => this.setRelayDeviceBinding(deviceId, binding),
      retain: (deviceId, binding) => this.queueOrRetainRelayDeviceRevoke(deviceId, binding)
    })
  }

  /** Drop a never-scanned mobile pending credential after a failed Anywhere mint. */
  discardPendingMobilePairingDevice(deviceId: string): void {
    const device = this.deviceRegistry?.getDevice(deviceId)
    if (!device || device.scope !== 'mobile' || device.lastSeenAt !== 0) {
      return
    }
    if (device.relayBinding && !this.queueRelayDeviceRevoke(device.relayBinding)) {
      return
    }
    try {
      this.deviceRegistry?.removeDevice(deviceId)
    } catch (error) {
      console.error('[runtime] Failed to drop an unused mobile pairing credential:', error)
    }
  }
}
