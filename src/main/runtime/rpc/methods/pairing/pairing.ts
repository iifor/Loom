import {
  DELEGATED_RUNTIME_DEVICE_SYNC_METHOD,
  DelegatedRuntimeDeviceSyncParamsSchema
} from '../../../../../shared/remote-runtime/pairing/delegated-runtime-device-contract'
import { SHARE_SELF } from '../../../../../shared/bots/bot-share-rpc-methods'
import { defineMethod } from '../../core'
import {
  DECLARE_LOOM_ACCOUNT_METHOD,
  DeclareLoomAccountParamsSchema
} from '../../../../../shared/remote-runtime/pairing/paired-desktop-account-contract'
import {
  pairedCreatorInstanceOfTerminal,
  pairedCreatorOfTerminal
} from '../../server/pairing/paired-terminal-creators'
import {
  LOOMD_DECLARE_CLIENT_METHOD,
  LOOMD_PEER_DESKTOPS_METHOD,
  LoomdDeclareClientParamsSchema,
  LoomdPeerDesktopsParamsSchema
} from '../../../../../shared/remote-runtime/loomd-lifecycle/loomd-peer-desktops-contract'
import { RegisterDeviceKeyParamsSchema } from '../../../../../shared/remote-runtime/pairing/device-key-registration-contract'
import { REGISTER_DEVICE_KEY_METHOD } from '../../../../../shared/remote-runtime/pairing/device-key-capability'
import { EXCHANGE_PAIRING_TICKET_METHOD } from '../../../../../shared/remote-runtime/pairing/ticket-exchange-capability'
import { ExchangePairingTicketParamsSchema } from '../../../../../shared/remote-runtime/pairing/ticket-exchange-contract'
import {
  PairingGetEndpointsParamsSchema,
  PairingProvisionRelayParamsSchema
} from '../../../../../shared/remote-runtime/relay/mobile-relay-credential-contract'
import {
  PAIRING_GET_DIRECT_ENDPOINTS_METHOD,
  PairingGetDirectEndpointsParamsSchema
} from '../../../../../shared/remote-runtime/pairing/pairing-direct-endpoints-contract'
import {
  PAIRING_CREATE_OFFER_METHOD,
  PairingCreateOfferParamsSchema
} from '../../../../../shared/remote-runtime/pairing/pairing-create-offer-contract'
import {
  PAIRING_LIST_DEVICES_METHOD,
  PAIRING_REVOKE_DEVICE_METHOD,
  PairingRevokeDeviceParamsSchema
} from '../../../../../shared/remote-runtime/pairing/pairing-device-admin-contract'

export const PAIRING_METHODS = [
  defineMethod({
    name: PAIRING_CREATE_OFFER_METHOD,
    // Only this host's owner CLI gets the context; paired clients never hold pairing-admin.
    permission: 'pairing-admin',
    share: 'not-shared',
    params: PairingCreateOfferParamsSchema,
    handler: async (params, ctx) => {
      if (!ctx.pairingAdmin) {
        throw new Error('pairing_context_unavailable')
      }
      const { callerTerminalHandle, ...offer } = params
      return await ctx.pairingAdmin.create(
        offer,
        pairedCreatorOfTerminal(callerTerminalHandle),
        pairedCreatorInstanceOfTerminal(callerTerminalHandle)
      )
    }
  }),
  defineMethod({
    name: PAIRING_LIST_DEVICES_METHOD,
    permission: 'pairing-admin',
    share: 'not-shared',
    params: null,
    handler: (_params, ctx) => {
      if (!ctx.pairingAdmin) {
        throw new Error('pairing_context_unavailable')
      }
      return ctx.pairingAdmin.listDevices()
    }
  }),
  defineMethod({
    name: PAIRING_REVOKE_DEVICE_METHOD,
    permission: 'pairing-admin',
    share: 'not-shared',
    params: PairingRevokeDeviceParamsSchema,
    handler: ({ deviceId }, ctx) => {
      if (!ctx.pairingAdmin) {
        throw new Error('pairing_context_unavailable')
      }
      return ctx.pairingAdmin.revokeDevice(deviceId)
    }
  }),
  defineMethod({
    name: 'pairing.getEndpoints',
    permission: 'pairing-admin',
    share: SHARE_SELF,
    params: PairingGetEndpointsParamsSchema,
    handler: async (params, ctx) => {
      if (!ctx.pairing) {
        throw new Error('pairing_context_unavailable')
      }
      return await ctx.pairing.getEndpoints(params)
    }
  }),
  defineMethod({
    name: PAIRING_GET_DIRECT_ENDPOINTS_METHOD,
    permission: 'pairing-admin',
    share: 'not-shared',
    params: PairingGetDirectEndpointsParamsSchema,
    handler: async (_params, ctx) => {
      if (!ctx.pairingDirectEndpoints) {
        throw new Error('pairing_context_unavailable')
      }
      return { v: 1, endpoints: await ctx.pairingDirectEndpoints() }
    }
  }),
  defineMethod({
    name: 'pairing.provisionRelay',
    permission: 'pairing-admin',
    share: SHARE_SELF,
    params: PairingProvisionRelayParamsSchema,
    handler: async (params, ctx) => {
      if (!ctx.pairing) {
        throw new Error('pairing_context_unavailable')
      }
      return await ctx.pairing.provisionRelay(params)
    }
  }),
  defineMethod({
    name: REGISTER_DEVICE_KEY_METHOD,
    permission: 'device-self',
    share: 'not-shared',
    params: RegisterDeviceKeyParamsSchema,
    handler: (params, ctx) => {
      if (!ctx.deviceSelf) {
        throw new Error('device_key_registration_unavailable')
      }
      return ctx.deviceSelf.registerDeviceKey(params)
    }
  }),
  defineMethod({
    name: DECLARE_LOOM_ACCOUNT_METHOD,
    permission: 'device-self',
    share: 'not-shared',
    params: DeclareLoomAccountParamsSchema,
    handler: (params, ctx) => {
      ctx.deviceSelf?.declareLoomAccount(params.account, params.clientInstanceId)
      return {}
    }
  }),
  defineMethod({
    name: EXCHANGE_PAIRING_TICKET_METHOD,
    permission: 'device-self',
    share: 'not-shared',
    params: ExchangePairingTicketParamsSchema,
    handler: (params, ctx) => {
      if (!ctx.deviceSelf) {
        throw new Error('pairing_ticket_exchange_unavailable')
      }
      return ctx.deviceSelf.exchangePairingTicket(params)
    }
  }),
  defineMethod({
    name: DELEGATED_RUNTIME_DEVICE_SYNC_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    params: DelegatedRuntimeDeviceSyncParamsSchema,
    handler: (params, ctx) => {
      if (!ctx.delegatedRuntimeDevices) {
        throw new Error('runtime_device_required')
      }
      return ctx.delegatedRuntimeDevices.sync(params.clients, params.clientInstanceId)
    }
  }),
  defineMethod({
    name: LOOMD_PEER_DESKTOPS_METHOD,
    // Paired desktops lack pairing-admin; they learn only other desktops' names, never credentials.
    permission: 'workspace',
    share: 'not-shared',
    params: LoomdPeerDesktopsParamsSchema,
    handler: (params, ctx) => {
      if (!ctx.peerDesktops) {
        throw new Error('runtime_device_required')
      }
      return ctx.peerDesktops.list(params.clientInstanceId)
    }
  }),
  defineMethod({
    name: LOOMD_DECLARE_CLIENT_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    params: LoomdDeclareClientParamsSchema,
    handler: (params, ctx) => {
      if (!ctx.peerDesktops) {
        throw new Error('runtime_device_required')
      }
      ctx.peerDesktops.declare(params.clientInstanceId)
      return {}
    }
  })
]
