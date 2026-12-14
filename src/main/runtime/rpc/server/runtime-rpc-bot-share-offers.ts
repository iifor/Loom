import {
  mintBotShareOffer,
  type BotShareOfferAsk,
  type BotShareOfferDeps
} from './pairing/bot-share-offer'
import type { BotTeamShareOffer } from '../../../../shared/bots/bot-team-share-seal'
import { RuntimeRpcPairing } from './runtime-rpc-pairing'

export class RuntimeRpcBotShareOffers extends RuntimeRpcPairing {
  /** A teammate's device asked to reach a shared bot: see `mintBotShareOffer`. */
  async mintBotShareOffer(ask: BotShareOfferAsk): Promise<BotTeamShareOffer> {
    return await mintBotShareOffer(this.botShareOfferDeps(), ask)
  }

  private botShareOfferDeps(): BotShareOfferDeps {
    const store = this.botShareDevices
    const relay = this.relayPairingProvider
    const hostPublicKeyB64 = this.e2eeKeypair?.publicKeyB64
    if (!store || !relay || !hostPublicKeyB64) {
      throw new Error('share_offer_unavailable')
    }
    return {
      store,
      relay,
      hostPublicKeyB64,
      bindRelay: (deviceId, binding) => this.setRelayDeviceBinding(deviceId, binding),
      revokeRelay: (binding) => {
        this.queueRelayDeviceRevoke(binding)
      }
    }
  }
}
