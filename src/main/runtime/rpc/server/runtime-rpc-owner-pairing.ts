import { withTestRelayInvite } from './pairing/runtime-relay-test-invite'
import { createOwnerPairingAdminContext } from './pairing/pairing-offer-requests'
import type { PairingAdminRpcContext } from '../core'
import { RuntimeRpcBotShareOffers } from './runtime-rpc-bot-share-offers'
import { withTimeout } from '../../../../shared/concurrency/promise-timeout-fallback'

// How long an automatic mint waits for an on-demand Relay install before reporting it missing.
const RELAY_PROVIDER_INSTALL_WAIT_MS = 15_000

export class RuntimeRpcOwnerPairing extends RuntimeRpcBotShareOffers {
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

  /** Test-only, dev builds (runtime-relay-endpoint.ts): a paired-desktop offer with a Relay invite. */
  withTestRelayInvite<T extends { pairingUrl: string; deviceId: string }>(offer: T) {
    return withTestRelayInvite(offer, {
      provider: async () => {
        const install = this.relayPairingProviderInstaller
        if (!this.relayPairingProvider && install) {
          await withTimeout(install(), RELAY_PROVIDER_INSTALL_WAIT_MS, undefined)
        }
        return this.relayPairingProvider
      },
      bind: (deviceId, binding) => this.setRelayDeviceBinding(deviceId, binding),
      retain: (deviceId, binding) => this.queueOrRetainRelayDeviceRevoke(deviceId, binding)
    })
  }
}
